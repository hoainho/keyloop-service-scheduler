import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { resolveImage } from './images.js';

const exec = promisify(execFile);

export const DB_USER = 'keyloop';
export const DB_PASSWORD = 'keyloop-test-password';
export const DB_NAME = 'keyloop';
export const OWNER_LABEL = 'keyloop.test.owner';
export const RUN_ID = process.env.KEYLOOP_TEST_RUN_ID ?? randomBytes(6).toString('hex');

export async function docker(...args: string[]): Promise<string> {
  const { stdout } = await exec('docker', args, { timeout: 60_000 });
  return stdout.trim();
}

export { waitForSql, type SqlReady } from '../../scripts/lib/wait-sql.mjs';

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

  static async start(): Promise<OwnedPostgres> {
    const resolved = resolveImage(process.env);
    const container = await new PostgreSqlContainer(resolved.image)
      .withDatabase(DB_NAME)
      .withUsername(DB_USER)
      .withPassword(DB_PASSWORD)
      .withLabels({ [OWNER_LABEL]: RUN_ID })
      .start();
    return new OwnedPostgres(container, container.getId(), resolved.image, resolved.mode);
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
      await docker('rm', '-f', '-v', newId);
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
      await docker('rm', '-f', '-v', id).catch(() => undefined);
    }
  }
}
