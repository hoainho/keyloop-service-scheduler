import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { runCommand } from '../db.mjs';
import { sweepOwned } from '../lib/owned.mjs';
import { createSetupBudget } from '../lib/setup-budget.mjs';
import { waitForSql } from '../lib/wait-sql.mjs';
import { fixtureFlags, fixtureOrigin } from './guard.mjs';
import { seed } from './seed.mjs';
import { nativeK6 } from '../../tools/delivery/load-native.mjs';

import { environment, headroom } from './environment.mjs';
import { readJson, write } from '../../tools/delivery/security/lib.mjs';
import { measure } from '../../tools/delivery/load-measure.mjs';
const warmOnly = process.argv.includes('--warmup-only');
const { negative } = fixtureFlags(process.argv.slice(2), process.env);
const tool = (bin, args, opts = {}) =>
  execFileSync(bin, args, { encoding: 'utf8', timeout: 30000, ...opts }).trim();
const envBase = { PATH: process.env.PATH, HOME: process.env.HOME };
const dockerHost = tool(
  'docker',
  ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
  {
    env: envBase,
  },
);
assert.match(dockerHost, /^unix:\/\/\/[^\r\n\0]+$/, 'Local Docker context required');
const dir = mkdtempSync(join(tmpdir(), 'keyloop-load-'));
const report = resolve('reports/T8', negative ? 'negative' : 'healthy', randomUUID());

console.log('Summary directory', report);
const save = (file, value) => write(join(report, file), JSON.stringify(value, null, 2) + '\n');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

async function runFixture(bin, race) {
  const owner = 't8-' + randomUUID();
  const env = {
    ...envBase,
    COMPOSE_PROJECT_NAME: owner,
    KEYLOOP_OWNER_LABEL: owner,
    KEYLOOP_DB_BIND: '127.0.0.1:0',
    KEYLOOP_API_PORT: '0',
    KEYLOOP_METRICS_PORT: '0',
    JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
  };
  const docker = (args, timeout = 30000) =>
    tool('docker', ['--host', dockerHost, ...args], { env, timeout });
  const compose = (args, timeout) =>
    docker(
      [
        'compose',
        '--env-file',
        '/dev/null',
        '-f',
        'compose.yaml',
        '-f',
        'scripts/load/compose.yaml',
        '--project-name',
        owner,
        ...args,
      ],
      timeout,
    );
  const services = JSON.parse(
    compose(['--profile', 'observability', 'config', '--format', 'json']),
  ).services;
  for (const image of [services?.db?.image, services?.scheduler?.image])
    assert.match(image ?? '', /@sha256:[0-9a-f]{64}$/, 'Pinned fixture image required');
  function service(name) {
    const cid = compose(['ps', '-q', name]);
    assert.match(cid, /^[0-9a-f]{12,64}$/);
    const [info] = JSON.parse(docker(['inspect', cid]));
    const ref = name === 'db' ? services.db.image : services.scheduler.image;
    const id = docker(['image', 'inspect', ref, '--format', '{{.Id}}']);
    return {
      origin: fixtureOrigin(owner, info, name, { ref, id }),
      image: info.Config.Image,
      imageId: info.Image,
    };
  }
  let db;
  try {
    const budget = createSetupBudget();
    compose(['up', '-d', 'db'], budget.remaining());
    const pgService = service('db');
    const dbUrl =
      'postgres://keyloop:keyloop-local-dev@' + new URL(pgService.origin).host + '/keyloop';
    await waitForSql(dbUrl, { totalMs: budget.remaining() });
    await runCommand({ command: 'up', url: dbUrl });
    db = new pg.Client({ connectionString: dbUrl });
    await db.connect();
    const catalog = await seed(db, privateKey, { race, negative });
    compose(['up', '-d', 'scheduler']);
    const app = service('scheduler');
    const fixture = { ...catalog, api: app.origin, owner };
    const deadline = Date.now() + 30000;
    for (;;) {
      try {
        if (
          (
            await fetch(app.origin + '/readyz', {
              redirect: 'error',
              signal: AbortSignal.timeout(1000),
            })
          ).ok
        )
          break;
      } catch {
        /* Wait for the owned HTTP listener. */
      }
      assert.ok(Date.now() < deadline, 'owned scheduler readiness');
      await delay(100);
    }
    const phases = race ? ['race'] : warmOnly ? ['warm'] : ['warm', 'ordinary'];
    save(
      (race ? 'race' : 'ordinary') + '-environment.json',
      await environment({ owner, tool, pgService, app, db, bin, docker, catalog, race, negative }),
    );
    const statuses = [];
    for (const phase of phases) {
      save(phase + '-headroom.json', headroom(tool, docker));
      statuses.push(measure(bin, phase, fixture, dir, report));
    }
    const {
      rows: [durable],
    } = await db.query(`SELECT (SELECT count(*)::int FROM appointments) bookings,
      (SELECT count(*)::int FROM outbox_events WHERE event_type='AppointmentConfirmed') events,
      (SELECT count(*)::int FROM idempotency_keys WHERE response IS NOT NULL) receipts,
      (SELECT count(DISTINCT (dealership_id,start_at))::int FROM appointments) rounds,
      (SELECT count(*)::int FROM appointments a LEFT JOIN outbox_events e ON e.appointment_id=a.id
      WHERE e.id IS NULL) missing_events,
      (SELECT count(*)::int FROM appointments a JOIN appointments b ON a.id<b.id AND a.dealership_id=b.dealership_id
      AND a.during && b.during AND (a.bay_id=b.bay_id OR a.technician_id=b.technician_id OR a.vehicle_id=b.vehicle_id)) AS overlapping_pairs`);
    save((race ? 'race' : 'ordinary') + '-durable.json', durable);
    console.log('Durable rows', durable);
    if (statuses.some((code) => code !== 0)) return statuses.find((code) => code !== 0);
    assert.equal(
      durable.bookings,
      phases.reduce(
        (sum, phase) =>
          sum + readJson(join(report, phase + '.json'), 'k6 summary').metrics.new_bookings.count,
        0,
      ),
    );
    assert.equal(durable.receipts, durable.bookings);
    assert.equal(durable.events, durable.bookings);
    assert.equal(durable.missing_events + durable.overlapping_pairs, 0);
    if (race) assert.equal(durable.rounds, 100);
    return 0;
  } finally {
    try {
      await db?.end();
    } finally {
      const result = sweepOwned({ run: docker, label: 'keyloop.owner', value: owner });
      console.log('Owned cleanup', result);
      assert.equal(result.leftovers, 0);
    }
  }
}
try {
  const bin = nativeK6(dir);
  const status = await runFixture(bin, false);
  process.exitCode = status === 0 && !negative && !warmOnly ? await runFixture(bin, true) : status;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
