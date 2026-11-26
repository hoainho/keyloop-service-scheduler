// T0 smoke against real PostgreSQL. Default: disposable Testcontainers database + the built
// server (dist/server.js). `--compose`: isolated Compose project, persistence across stop/start.
// `--wait-db <url>`: bounded SQL readiness only (used by `make run`).
// Cleanup touches only resources this script created.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { describeImageMode, resolveImage } from './lib/images.mjs';
import { listOwned, removeOwned, sweepOwned } from './lib/owned.mjs';
import {
  boundedSetup,
  budgetFromEnv,
  commandTimeout,
  createSetupBudget,
} from './lib/setup-budget.mjs';
import { waitForSql } from './lib/wait-sql.mjs';

const USER = 'keyloop';
const PASSWORD = 'keyloop-smoke-password';
const DB = 'keyloop';
const OWNER_LABEL = 'keyloop.smoke.owner';
const SETUP_LABEL = 'keyloop.smoke.setup';
const COMPOSE_OWNER_LABEL = 'keyloop.owner';

const log = (message) => process.stdout.write(`${message}\n`);
const runDocker = (args, timeout = 120_000) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout }).trim();
const urlFor = (port) => `postgres://${USER}:${PASSWORD}@127.0.0.1:${port}/${DB}`;

async function sql(url, text) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2_000 });
  client.on('error', () => undefined);
  await client.connect();
  try {
    return await client.query(text);
  } finally {
    await client.end();
  }
}

async function waitReady(url, label, budget) {
  const ready = await waitForSql(url, { totalMs: budget.remaining() });
  log(
    `${label}: SQL ready after ${ready.attempts} attempt(s), ${ready.elapsedMs} ms: ${JSON.stringify(ready.result)}`,
  );
}

const ownedIds = (setupId) =>
  listOwned({ run: runDocker, kind: 'container', label: SETUP_LABEL, value: setupId });

const removeOwnedContainer = (id, setupId) =>
  removeOwned({ run: runDocker, kind: 'container', id, label: SETUP_LABEL, value: setupId });

function startServer(databaseUrl) {
  const child = spawn(process.execPath, ['dist/server.js'], {
    env: { PATH: process.env.PATH ?? '', DATABASE_URL: databaseUrl, PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`server did not report ready; output: ${output}`)),
      15_000,
    );
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      for (const line of output.split('\n')) {
        if (!line.startsWith('{')) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.event === 'ready') {
            clearTimeout(timer);
            resolve(msg.port);
          }
        } catch {
          // partial line
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited (${code}) before ready; output: ${output}`));
    });
  });
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  );
  return { child, ready, exited, output: () => output };
}

async function serverSmoke() {
  const resolved = resolveImage(process.env);
  log(describeImageMode(process.env));
  const budget = createSetupBudget(budgetFromEnv(process.env));
  const setupId = randomBytes(4).toString('hex');
  let server;
  try {
    const { url } = await boundedSetup({
      budget,
      secrets: [PASSWORD],
      start: async (b) => {
        const container = await new PostgreSqlContainer(resolved.image)
          .withDatabase(DB)
          .withUsername(USER)
          .withPassword(PASSWORD)
          .withLabels({ [OWNER_LABEL]: setupId, [SETUP_LABEL]: setupId })
          .withStartupTimeout(b.remaining())
          .start();
        return { url: urlFor(container.getMappedPort(5432)) };
      },
      waitReady: ({ url }) => waitReady(url, 'database', budget),
      diagnostics: async () =>
        ownedIds(setupId)
          .map((id) =>
            execFileSync('docker', ['logs', '--tail', '40', id], {
              encoding: 'utf8',
              timeout: 10_000,
              stdio: ['ignore', 'pipe', 'pipe'],
            }),
          )
          .join('\n'),
      cleanup: async () => {
        for (const id of ownedIds(setupId)) removeOwnedContainer(id, setupId);
      },
    });
    server = startServer(url);
    const port = await server.ready;
    log(`server listening on 127.0.0.1:${port} (PORT=0, learned from the ready message)`);
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    const ready = await fetch(`http://127.0.0.1:${port}/readyz`);
    const bodies = [await health.text(), await ready.text()];
    log(`GET /healthz -> ${health.status} ${bodies[0]}`);
    log(`GET /readyz  -> ${ready.status} ${bodies[1]}`);
    if (health.status !== 200 || bodies[0] !== '{"status":"ok"}')
      throw new Error('healthz contract violated');
    if (ready.status !== 200 || bodies[1] !== '{"status":"ready"}')
      throw new Error('readyz contract violated');
    const started = Date.now();
    process.kill(server.child.pid, 'SIGTERM');
    const exit = await Promise.race([
      server.exited,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('server did not exit within 5 s')), 5_000),
      ),
    ]);
    const elapsed = Date.now() - started;
    log(`server exited code=${exit.code} signal=${exit.signal} after ${elapsed} ms`);
    if (exit.code !== 0) throw new Error(`unexpected exit code ${exit.code}`);
    log('smoke:t0 OK');
  } finally {
    if (server && server.child.exitCode === null && server.child.signalCode === null) {
      try {
        process.kill(-server.child.pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    for (const id of ownedIds(setupId)) removeOwnedContainer(id, setupId);
  }
}

// Compose startup uses the same single 60 s budget (project creation, `up`, SQL readiness); the
// restart that follows is a second startup and gets its own 60 s budget. Teardown is separate.
async function composeSmoke() {
  const resolved = resolveImage(process.env);
  log(describeImageMode(process.env));
  const ownerId = randomBytes(4).toString('hex');
  const project = `keyloop-smoke-${ownerId}`;
  const env = {
    ...process.env,
    KEYLOOP_OWNER_LABEL: ownerId,
    KEYLOOP_DB_IMAGE: resolved.image,
    KEYLOOP_DB_BIND: '127.0.0.1:',
  };
  const compose = (args, timeout = 60_000) => {
    try {
      return execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', ...args], {
        encoding: 'utf8',
        env,
        timeout,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch (error) {
      if (error.code === 'ETIMEDOUT') {
        throw new Error(
          `setup budget exhausted: compose ${args[0]} exceeded its ${timeout} ms command timeout`,
          { cause: error },
        );
      }
      throw error;
    }
  };
  const hostPort = (budget) =>
    Number(compose(['port', 'db', '5432'], commandTimeout(budget, 10_000)).split(':').pop());
  const composeUrl = (budget) =>
    `postgres://keyloop:keyloop-local-dev@127.0.0.1:${hostPort(budget)}/keyloop`;
  const startup = (budget, start) =>
    boundedSetup({
      budget,
      secrets: ['keyloop-local-dev'],
      start,
      waitReady: async () => {
        const url = composeUrl(budget);
        await waitReady(url, 'compose db', budget);
        return url;
      },
      diagnostics: async () => compose(['logs', '--no-color', '--tail', '40', 'db'], 10_000),
      cleanup: async () => {
        teardown();
      },
    });
  const owned = (kind) =>
    listOwned({ run: runDocker, kind, label: COMPOSE_OWNER_LABEL, value: ownerId });
  // Guarded teardown: containers, then volumes, then networks, each removed only by an exact ID
  // whose own inspected label equals this run's value. Never a blanket `compose down`.
  const teardown = () => {
    const swept = sweepOwned({ run: runDocker, label: COMPOSE_OWNER_LABEL, value: ownerId });
    log(`owned cleanup (guarded, per resource): ${JSON.stringify(swept)}`);
    return swept;
  };
  const verifiedDbId = (budget, expectedId) => {
    const id = runDocker(
      [
        'ps',
        '-a',
        '-q',
        '--no-trunc',
        '--filter',
        `label=com.docker.compose.project=${project}`,
        '--filter',
        'label=com.docker.compose.service=db',
      ],
      commandTimeout(budget),
    );
    if (!/^(?:[a-f0-9]{12}|[a-f0-9]{64})$/.test(id) || (expectedId && id !== expectedId))
      throw new Error('refusing db stop/start: expected one matching service container ID');
    const owner = runDocker(
      ['container', 'inspect', '-f', `{{index .Config.Labels "${COMPOSE_OWNER_LABEL}"}}`, id],
      commandTimeout(budget),
    );
    if (owner !== ownerId)
      throw new Error('refusing db stop/start: service container owner does not match this run');
    return id;
  };
  log(`compose project ${project} (owner label ${COMPOSE_OWNER_LABEL}=${ownerId})`);
  try {
    const budget = createSetupBudget(budgetFromEnv(process.env));
    await startup(budget, (b) => compose(['up', '-d', 'db'], commandTimeout(b)));
    log(
      `owned resources: containers=${owned('container').length} volumes=${owned('volume').length} networks=${owned('network').length}`,
    );
    let url = composeUrl(createSetupBudget());
    const version = (await sql(url, 'SHOW server_version')).rows[0].server_version;
    log(`server_version ${version}`);
    if (!version.startsWith('16.')) throw new Error(`expected PostgreSQL 16, got ${version}`);
    await sql(url, 'CREATE TABLE smoke_marker (id int PRIMARY KEY, note text)');
    await sql(url, "INSERT INTO smoke_marker VALUES (1, 'survives stop/start')");
    const stopBudget = createSetupBudget();
    const id = verifiedDbId(stopBudget);
    runDocker(['stop', id], commandTimeout(stopBudget));
    await startup(createSetupBudget(budgetFromEnv(process.env)), (b) => {
      const stoppedId = verifiedDbId(b, id);
      return runDocker(['start', stoppedId], commandTimeout(b));
    });
    url = composeUrl(createSetupBudget());
    const row = (await sql(url, 'SELECT id, note FROM smoke_marker')).rows[0];
    log(`row after stop/start: ${JSON.stringify(row)}`);
    if (row?.note !== 'survives stop/start') throw new Error('row did not survive stop/start');
    log('smoke:t0 --compose OK');
  } finally {
    // Exact-ID plus label check before every removal; a leftover fails the run.
    const swept = teardown();
    if (swept.leftovers > 0) process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
try {
  if (args[0] === '--wait-db') {
    if (!args[1]) throw new Error('usage: --wait-db <url>');
    await waitReady(args[1], 'database', createSetupBudget());
  } else if (args.includes('--compose')) {
    await composeSmoke();
  } else {
    await serverSmoke();
  }
} catch (error) {
  process.stdout.write(`smoke:t0 FAILED: ${error.message}\n`);
  process.exitCode = 1;
}
