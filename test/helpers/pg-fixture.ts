import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { resolveImage } from './images.js';
import { listOwned, removeOwned } from '../../scripts/lib/owned.mjs';
import { boundedSetup, createSetupBudget } from '../../scripts/lib/setup-budget.mjs';
import { TcpProxy } from './tcp-proxy.js';

const exec = promisify(execFile);

export const DB_USER = 'keyloop';
export const DB_PASSWORD = 'keyloop-test-password';
export const DB_NAME = 'keyloop';
export const OWNER_LABEL = 'keyloop.test.owner';
export const SETUP_LABEL = 'keyloop.test.setup';
export const RUN_ID = process.env.KEYLOOP_TEST_RUN_ID ?? randomBytes(6).toString('hex');

/** Synchronous docker runner for the guarded-cleanup helpers (scripts/lib/owned.mjs). */
export function dockerSync(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000 }).trim();
}

/** Removes a container only by exact ID and only when it carries this run's owner label. */
export function removeOwnedContainer(
  id: string,
  label: string,
  value: string,
): 'removed' | 'skipped' {
  return removeOwned({ run: dockerSync, kind: 'container', id, label, value });
}

export async function docker(...args: string[]): Promise<string> {
  const { stdout } = await exec('docker', args, { timeout: 60_000 });
  return stdout.trim();
}

import { waitForSql, type SqlReady } from '../../scripts/lib/wait-sql.mjs';

export { waitForSql, type SqlReady };

export function urlFor(host: string, port: number, applicationName?: string): string {
  const base = `postgres://${DB_USER}:${DB_PASSWORD}@${host}:${port}/${DB_NAME}`;
  return applicationName ? `${base}?application_name=${applicationName}` : base;
}

/** An owned PostgreSQL container whose lifecycle (stop/start/republish) the test controls. */
export class OwnedPostgres {
  private readonly ids: string[];

  private constructor(
    private container: StartedPostgreSqlContainer | undefined,
    initialId: string,
    readonly image: string,
    readonly mode: 'official' | 'alternate-pg16',
  ) {
    this.ids = [initialId];
  }

  static async start(
    options: { setupId?: string; startupTimeoutMs?: number; verifiedPreload?: boolean } = {},
  ): Promise<OwnedPostgres> {
    const resolved = resolveImage(process.env);
    let image = resolved.image;
    if (options.verifiedPreload) {
      if (resolved.mode !== 'official')
        throw new Error('preload proof requires official images and default Ryuk');
      const platform = dockerSync(['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}']);
      image = execFileSync(
        process.execPath,
        [resolve('scripts/images/load-images.mjs'), platform, '--startup-image'],
        {
          cwd: 'reports/preload',
          encoding: 'utf8',
          timeout: 10000,
        },
      ).trim();
      console.log('verified preload startup reference', image);
    }
    let builder = new PostgreSqlContainer(image)
      .withDatabase(DB_NAME)
      .withUsername(DB_USER)
      .withPassword(DB_PASSWORD)
      .withLabels({
        [OWNER_LABEL]: RUN_ID,
        ...(options.setupId ? { [SETUP_LABEL]: options.setupId } : {}),
      });
    if (options.startupTimeoutMs !== undefined) {
      builder = builder.withStartupTimeout(options.startupTimeoutMs);
    }
    const container = await builder.start();
    return new OwnedPostgres(container, container.getId(), image, resolved.mode);
  }

  get id(): string {
    return this.ids[this.ids.length - 1] as string;
  }

  async hostPort(): Promise<number> {
    const out = await docker(
      'inspect',
      '-f',
      '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',
      this.id,
    );
    return Number(out);
  }

  async stop(): Promise<void> {
    await docker('stop', '--time', '5', this.id);
  }

  async start(): Promise<void> {
    await docker('start', this.id);
  }

  /**
   * Replace the stopped database with a new container on the SAME data volume published on a
   * different host port. Returns the old and new host ports.
   */
  async republishOnDifferentPort(): Promise<{ oldPort: number; newPort: number }> {
    const oldPort = await this.hostPort();
    await this.stop();
    const oldId = this.id;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const newId = await docker(
        'run',
        '-d',
        '--label',
        `${OWNER_LABEL}=${RUN_ID}`,
        '--volumes-from',
        oldId,
        '-p',
        '127.0.0.1::5432',
        '-e',
        `POSTGRES_USER=${DB_USER}`,
        '-e',
        `POSTGRES_PASSWORD=${DB_PASSWORD}`,
        '-e',
        `POSTGRES_DB=${DB_NAME}`,
        this.image,
      );
      this.ids.push(newId);
      const newPort = await this.hostPort();
      if (newPort !== oldPort) return { oldPort, newPort };
      removeOwnedContainer(newId, OWNER_LABEL, RUN_ID);
      this.ids.pop();
    }
    throw new Error('could not obtain a different published port for the replacement database');
  }

  async connectDirect(applicationName = 'keyloop-test-admin'): Promise<pg.Client> {
    const client = new pg.Client({
      connectionString: urlFor('127.0.0.1', await this.hostPort(), applicationName),
    });
    client.on('error', () => undefined);
    await client.connect();
    return client;
  }

  async sessionCount(applicationName: string): Promise<number> {
    const admin = await this.connectDirect();
    try {
      const res = await admin.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM pg_stat_activity WHERE application_name = $1',
        [applicationName],
      );
      return Number(res.rows[0]?.n ?? '0');
    } finally {
      await admin.end();
    }
  }

  /** Owned cleanup: only containers created by this fixture (by id) and their volumes. */
  async dispose(): Promise<void> {
    if (this.container) {
      await this.container.stop({ remove: false }).catch(() => undefined);
      this.container = undefined;
    }
    for (const id of this.ids) {
      removeOwnedContainer(id, OWNER_LABEL, RUN_ID);
    }
  }
}

export interface StartedDatabase {
  readonly db: OwnedPostgres;
  readonly proxy: TcpProxy;
  readonly appUrl: string;
  readonly ready: SqlReady;
}

export interface StartOptions {
  readonly totalMs?: number;
  readonly setupId?: string;
  readonly verifiedPreload?: boolean;
  readonly log?: (message: string) => void;
  /** Test seam: runs after the proxy exists and before SQL readiness is awaited. */
  readonly beforeReady?: (proxy: TcpProxy) => void;
}

/**
 * Real PostgreSQL setup under ONE 60 s budget: container startup (including its own wait
 * strategy and image pull), proxy creation and SQL readiness through the final endpoint share it,
 * so SQL readiness only gets what startup left. On failure it logs bounded sanitized container
 * logs and removes only the containers this setup created (label `keyloop.test.setup`).
 */
export async function startDatabaseWithProxy(options: StartOptions = {}): Promise<StartedDatabase> {
  const budget = createSetupBudget(options.totalMs);
  const setupId = options.setupId ?? randomBytes(5).toString('hex');
  let db: OwnedPostgres | undefined;
  let proxy: TcpProxy | undefined;
  let ready: SqlReady | undefined;
  const owned = (): string[] =>
    listOwned({ run: dockerSync, kind: 'container', label: SETUP_LABEL, value: setupId });

  await boundedSetup({
    budget,
    secrets: [DB_PASSWORD],
    ...(options.log ? { log: options.log } : {}),
    start: async (b) => {
      db = await OwnedPostgres.start({
        setupId,
        startupTimeoutMs: b.remaining(),
        verifiedPreload: options.verifiedPreload === true,
      });
      proxy = await TcpProxy.start({ host: '127.0.0.1', port: await db.hostPort() });
      options.beforeReady?.(proxy);
      return proxy;
    },
    waitReady: async (started, { totalMs }) => {
      ready = await waitForSql(urlFor('127.0.0.1', started.port), { totalMs });
    },
    diagnostics: async () => {
      const chunks: string[] = [];
      for (const id of owned()) {
        const r = await exec('docker', ['logs', '--tail', '40', id], { timeout: 10_000 });
        chunks.push(`${r.stdout}${r.stderr}`);
      }
      return chunks.join('\n');
    },
    cleanup: async () => {
      await proxy?.close().catch(() => undefined);
      for (const id of owned()) removeOwnedContainer(id, SETUP_LABEL, setupId);
    },
  });
  if (!db || !proxy || !ready) throw new Error('setup finished without a database');
  return { db, proxy, appUrl: urlFor('127.0.0.1', proxy.port), ready };
}
