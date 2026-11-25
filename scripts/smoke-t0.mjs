// T0 smoke against real PostgreSQL. Default: disposable Testcontainers database + the built
// server (dist/server.js). `--compose`: isolated Compose project, persistence across stop/start.
// `--wait-db <url>`: bounded SQL readiness only (used by `make run`).
// Cleanup touches only resources this script created.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { describeImageMode, resolveImage } from './lib/images.mjs';
import { waitForSql } from './lib/wait-sql.mjs';

const USER = 'keyloop';
const PASSWORD = 'keyloop-smoke-password';
const DB = 'keyloop';
const OWNER_LABEL = 'keyloop.smoke.owner';

const log = (message) => process.stdout.write(`${message}\n`);
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000 }).trim();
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

async function waitReady(url, label) {
  const ready = await waitForSql(url);
  log(
    `${label}: SQL ready after ${ready.attempts} attempt(s), ${ready.elapsedMs} ms: ${JSON.stringify(ready.result)}`,
  );
}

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
  const container = await new PostgreSqlContainer(resolved.image)
    .withDatabase(DB)
    .withUsername(USER)
    .withPassword(PASSWORD)
    .withLabels({ [OWNER_LABEL]: randomBytes(4).toString('hex') })
    .start();
  const id = container.getId();
  let server;
  try {
    const url = urlFor(container.getMappedPort(5432));
    await waitReady(url, 'database');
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
    await container.stop({ remove: false }).catch(() => undefined);
    try {
      docker('rm', '-f', '-v', id);
    } catch {
      // already removed
    }
  }
}

async function composeSmoke() {
  const resolved = resolveImage(process.env);
  log(describeImageMode(process.env));
  const project = `keyloop-smoke-${randomBytes(4).toString('hex')}`;
  const env = {
    ...process.env,
    KEYLOOP_DB_IMAGE: resolved.image,
    KEYLOOP_DB_BIND: '127.0.0.1:',
  };
  const compose = (...args) =>
    execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', ...args], {
      encoding: 'utf8',
      env,
      timeout: 180_000,
    }).trim();
  const hostPort = () => Number(compose('port', 'db', '5432').split(':').pop());
  try {
    compose('up', '-d', 'db');
    log(`compose project ${project} published db on 127.0.0.1:${hostPort()}`);
    const composeUrl = () => `postgres://keyloop:keyloop-local-dev@127.0.0.1:${hostPort()}/keyloop`;
    let url = composeUrl();
    await waitReady(url, 'compose db');
    const version = (await sql(url, 'SHOW server_version')).rows[0].server_version;
    log(`server_version ${version}`);
    if (!version.startsWith('16.')) throw new Error(`expected PostgreSQL 16, got ${version}`);
    await sql(url, 'CREATE TABLE smoke_marker (id int PRIMARY KEY, note text)');
    await sql(url, "INSERT INTO smoke_marker VALUES (1, 'survives stop/start')");
    compose('stop', 'db');
    compose('start', 'db');
    url = composeUrl();
    await waitReady(url, 'compose db after restart');
    const row = (await sql(url, 'SELECT id, note FROM smoke_marker')).rows[0];
    log(`row after stop/start: ${JSON.stringify(row)}`);
    if (row?.note !== 'survives stop/start') throw new Error('row did not survive stop/start');
    log('smoke:t0 --compose OK');
  } finally {
    try {
      compose('down', '-v');
    } catch (error) {
      log(`cleanup warning: ${error.message.split('\n')[0]}`);
    }
  }
}

const args = process.argv.slice(2);
try {
  if (args[0] === '--wait-db') {
    if (!args[1]) throw new Error('usage: --wait-db <url>');
    await waitReady(args[1], 'database');
  } else if (args.includes('--compose')) {
    await composeSmoke();
  } else {
    await serverSmoke();
  }
} catch (error) {
  process.stdout.write(`smoke:t0 FAILED: ${error.message}\n`);
  process.exitCode = 1;
}
