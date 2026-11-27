// Isolated Compose playback for the T7 screenshots and T9 recording.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { SignJWT } from 'jose';
import { runCommand } from './db.mjs';
import { sweepOwned } from './lib/owned.mjs';
import { createSetupBudget } from './lib/setup-budget.mjs';
import { waitForSql } from './lib/wait-sql.mjs';

const quickstart = process.argv.includes('--quickstart');
const owner = 't7-' + randomUUID();
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const env = {
  ...process.env,
  COMPOSE_PROJECT_NAME: owner,
  KEYLOOP_OWNER_LABEL: owner,
  JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
  KEYLOOP_DB_BIND: '127.0.0.1:0',
  KEYLOOP_API_PORT: '0',
  KEYLOOP_METRICS_PORT: '0',
  KEYLOOP_PROMETHEUS_PORT: '0',
  KEYLOOP_GRAFANA_PORT: '0',
  KEYLOOP_JAEGER_PORT: '0',
};
const docker = (args, timeout = 60000) =>
  execFileSync('docker', args, { env, encoding: 'utf8', timeout }).trim();
const compose = (args, timeout) =>
  docker(['compose', '--profile', 'observability', ...args], timeout);
function endpoint(service, port) {
  const result = compose(['port', service, String(port)]);
  assert.match(result, /^127\.0\.0\.1:\d+$/);
  return result;
}
async function available(url) {
  const until = Date.now() + 30000;
  do {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {
      /* The service may still be initializing. */
    }
    await delay(250);
  } while (Date.now() < until);
  throw new Error('Service did not become ready at ' + url);
}

try {
  const budget = createSetupBudget();
  compose(['up', '-d', 'db'], budget.remaining());
  const dbId = compose(['ps', '-q', 'db']);
  assert.equal(docker(['inspect', '-f', '{{index .Config.Labels "keyloop.owner"}}', dbId]), owner);
  const db = 'postgres://keyloop:keyloop-local-dev@' + endpoint('db', 5432) + '/keyloop';
  await waitForSql(db, { totalMs: budget.remaining() });
  const client = new pg.Client({ connectionString: db });
  await client.connect();
  try {
    await client.query(
      'COMMENT ON DATABASE keyloop IS ' + pg.escapeLiteral('keyloop.test.owner=' + owner),
    );
    await runCommand({ command: 'up', url: db });
    await runCommand({
      command: 'seed',
      url: db,
      disposable: true,
      ownerRun: owner,
      expectedDatabase: 'keyloop',
    });
    compose(['up', '-d', 'scheduler', ...(quickstart ? [] : ['jaeger', 'prometheus', 'grafana'])]);
    const api = 'http://' + endpoint('scheduler', 3000);
    await available(api + '/readyz');
    const jwt = await new SignJWT({ dealershipId: 'd1000000-0000-0000-0000-000000000001' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('keyloop-local-demo')
      .setAudience('keyloop-scheduler')
      .setSubject('synthetic-demo')
      .setNotBefore('0s')
      .setExpirationTime('5m')
      .sign(privateKey);
    const headers = { authorization: 'Bearer ' + jwt };
    const ok = await fetch(api + '/appointments', { headers });
    assert.equal(ok.status, 200);
    const forbidden = await fetch(
      api + '/appointments?dealershipId=d2000000-0000-0000-0000-000000000002',
      { headers },
    );
    assert.equal(forbidden.status, 403);
    if (!quickstart) await delay(10500); // Sample both business outcome series before the booking walkthrough.
    execFileSync('bash', ['scripts/demo.sh', '--fixture'], {
      env: { ...env, API_URL: api, DEMO_AUTHORIZATION: 'Bearer ' + jwt },
      stdio: 'inherit',
      timeout: 60000,
    });
    if (!quickstart) {
      const metrics = 'http://' + endpoint('scheduler', 9090) + '/metrics';
      const grafana = 'http://' + endpoint('grafana', 3000);
      const jaeger = 'http://' + endpoint('jaeger', 16686);
      await Promise.all([
        available(metrics),
        available(grafana + '/api/health'),
        available(jaeger),
      ]);
      const {
        rows: [event],
      } = await client.query(
        "SELECT traceparent FROM outbox_events WHERE event_type='AppointmentConfirmed'",
      );
      const traceId = event.traceparent.split('-')[1];
      assert.match(traceId, /^[a-f0-9]{32}$/);
      const traceUrl = jaeger + '/trace/' + traceId;
      const dashboardUrl = grafana + '/d/keyloop-scheduler/service-scheduler';
      await available(jaeger + '/api/traces/' + traceId);
      await delay(10500);
      const samples = (await (await fetch(metrics)).text())
        .split('\n')
        .filter(
          (line) =>
            line.startsWith('keyloop_http_requests_total{route="/appointments') ||
            line.startsWith('keyloop_http_requests_total{route="/dealerships/'),
        );
      const total = (lines) => lines.reduce((sum, line) => sum + Number(line.split(' ').at(-1)), 0);
      console.log(
        'RED completed business requests',
        total(samples),
        '5xx',
        total(samples.filter((line) => line.includes('outcome="5xx"'))),
      );
      console.log(
        (await (await fetch(metrics)).text())
          .split('\n')
          .filter((line) => line.startsWith('keyloop_eligible_requests_total{'))
          .join('\n'),
      );
      console.log('Jaeger', traceUrl, 'Grafana', dashboardUrl, 'Metrics', metrics);
      if (process.argv.includes('--capture'))
        execFileSync(
          process.execPath,
          [
            'tools/media/capture-observability.mjs',
            traceUrl,
            dashboardUrl,
            metrics,
            ...process.argv.slice(2).filter((arg) => arg === '--grafana-only' || arg === '--video'),
          ],
          { stdio: 'inherit', env: process.env, timeout: 90000 },
        );
      if (process.argv.includes('--record')) await delay(90000);
    }
  } finally {
    await client.end();
  }
} finally {
  const result = sweepOwned({ run: docker, label: 'keyloop.owner', value: owner });
  console.log('Owned cleanup', result);
  assert.equal(result.leftovers, 0);
}
