import { afterEach, beforeEach, expect, it } from 'vitest';
import type pg from 'pg';
import { runCommand } from '../../scripts/db.mjs';
import { seedRows } from '../../scripts/db/seed.mjs';
import { server } from '../helpers/observability-server.js';
import { bearer } from '../helpers/jwt-fixture.js';
import {
  startDatabaseWithProxy,
  docker,
  OWNER_LABEL,
  RUN_ID,
  waitForSql,
  removeOwnedContainer,
} from '../helpers/pg-fixture.js';

let fixture: Awaited<ReturnType<typeof startDatabaseWithProxy>>;
let app: Awaited<ReturnType<typeof server>>;
let db: pg.Client | undefined;
const dealer = 'd1000000-0000-0000-0000-000000000001',
  service = '51600000-0000-0000-0000-000000000060';
const date = new Date(Date.now() + 7 * 86400000);
date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7));
const day = date.toISOString().slice(0, 10);
const body = {
  dealershipId: dealer,
  customerId: 'c1100000-0000-0000-0000-000000000011',
  vehicleId: 'e1100000-0000-0000-0000-000000000011',
  serviceTypeId: service,
  startAt: day + 'T10:00:00Z',
};
const availability =
  '/dealerships/' + dealer + '/availability?serviceTypeId=' + service + '&date=' + day;
function request(path: string, payload?: unknown, key = 'outage-key') {
  return fetch(app.url + path, {
    method: payload ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      authorization: bearer(),
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
}
async function owned(action: 'stop' | 'start') {
  const id = fixture.db.id;
  expect(await docker('inspect', '-f', '{{index .Config.Labels "' + OWNER_LABEL + '"}}', id)).toBe(
    RUN_ID,
  );
  await docker(action, ...(action === 'stop' ? ['--time', '2'] : []), id);
}
async function durable() {
  return (
    await db!.query(`SELECT
    (SELECT array_agg((id,version,start_at)::text ORDER BY id) FROM appointments) appointments,
    (SELECT array_agg((appointment_id,event_type,appointment_version)::text ORDER BY appointment_id,appointment_version) FROM outbox_events) events,
    (SELECT array_agg((key,response)::text ORDER BY key) FROM idempotency_keys) receipts`)
  ).rows[0];
}
beforeEach(async () => {
  fixture = await startDatabaseWithProxy();
  await runCommand({ command: 'up', url: fixture.appUrl });
  db = await fixture.db.connectDirect();
  await seedRows(db);
  app = await server(fixture.appUrl, { SHUTDOWN_GRACE_MS: '750' });
});
afterEach(async () => {
  await app?.close();
  await db?.end();
  db = undefined;
  await fixture?.proxy.close();
  if (fixture) expect(removeOwnedContainer(fixture.db.id, OWNER_LABEL, RUN_ID)).toBe('removed');
});
it('OUTAGE rejects authenticated operations atomically and recovers after a real DB restart', async () => {
  const initial = await request('/appointments', body, 'initial');
  expect(initial.status).toBe(201);
  const target =
    '/appointments/' +
    ((await initial.json()) as { appointmentId: string }).appointmentId +
    '/reschedule';
  const move = { dealershipId: dealer, expectedVersion: 1, startAt: day + 'T13:00:00Z' };
  const second = { ...body, startAt: day + 'T15:00:00Z' };
  const before = await durable();
  await db!.end();
  db = undefined;
  await owned('stop');
  for (const [path, payload, status, bound] of [
    ['/healthz', undefined, 200, 1500],
    ['/readyz', undefined, 503, 1500],
    [availability, undefined, 503, 5000],
    ['/appointments', second, 503, 5000],
    [target, move, 503, 5000],
  ] as const) {
    const start = performance.now(),
      res = await request(path, payload);
    const ms = performance.now() - start;
    console.log(path.split('?')[0], res.status, Math.round(ms), 'ms');
    expect(res.status).toBe(status);
    expect(ms).toBeLessThan(bound);
  }
  await owned('start');
  fixture.proxy.setUpstream('127.0.0.1', await fixture.db.hostPort());
  await waitForSql(fixture.appUrl, { totalMs: 10000 });
  db = await fixture.db.connectDirect();
  expect(await durable()).toEqual(before);
  expect((await request('/readyz')).status).toBe(200);
  expect((await request(availability)).status).toBe(200);
  expect((await request('/appointments', second)).status).toBe(201);
  expect((await request(target, move, 'move')).status).toBe(200);
});

it.each(['release', 'expire'] as const)(
  'DRAIN %s verifies SIGTERM at a real precommit barrier',
  async (mode) => {
    await db!.query(`CREATE FUNCTION hold_event() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(8801); RETURN NEW; END $$;
    CREATE TRIGGER held BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION hold_event();
    SELECT pg_advisory_lock(8801)`);
    const pending = request('/appointments', body, 'drain-key').then(
      async (r) => {
        const payload = await r.json();
        console.log(mode, 'booking HTTP', r.status);
        return { status: r.status, payload };
      },
      () => ({ status: 0, payload: null }),
    );
    const blocked = () =>
      db!.query(
        "SELECT pid, (1000*extract(epoch from clock_timestamp()-query_start))::int age_ms FROM pg_stat_activity WHERE application_name='keyloop-app' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
      );
    try {
      await expect.poll(async () => (await blocked()).rowCount, { interval: 10 }).toBe(1);
      const start = performance.now();
      expect(app.child.kill('SIGTERM')).toBe(true);
      await expect.poll(() => app.logs()).toContain('"event":"shutdown"');
      await expect(
        fetch(app.url + '/healthz', { signal: AbortSignal.timeout(700) }),
      ).rejects.toThrow();
      if (mode === 'release') {
        const waiting = await blocked();
        console.log('locked statement before release', waiting.rows);
        expect(waiting.rowCount).toBe(1);
        expect(waiting.rows[0].age_ms).toBeLessThan(2000);
        await db!.query('SELECT pg_advisory_unlock(8801)');
      }
      const [code] = await app.exited;
      const ms = performance.now() - start;
      console.log(
        'shutdown outcome',
        app
          .logs()
          .split('\n')
          .find((line) => line.includes('"event":"shutdown_complete"')),
      );
      console.log('SIGTERM', mode, 'exit', code, 'elapsed ms', Math.round(ms));
      expect(ms).toBeLessThan(5000);
      expect(code).toBe(mode === 'release' ? 0 : 1);
      expect(app.logs()).toContain('"timedOut":' + (mode === 'expire'));
    } finally {
      await db!.query('SELECT pg_advisory_unlock_all()');
    }
    const reply = await pending;
    expect(reply.status).toBe(mode === 'release' ? 201 : 0);
    await expect.poll(() => fixture.db.sessionCount('keyloop-app')).toBe(0);
    const rows = await durable();
    for (const group of [rows.appointments, rows.events, rows.receipts])
      expect(group ?? []).toHaveLength(mode === 'release' ? 1 : 0);
    if (mode === 'release') {
      const id = rows.appointments[0].slice(1, 37);
      expect(reply.payload).toMatchObject({ appointmentId: id });
      expect(rows.events[0]).toContain(id);
      expect(rows.receipts[0]).toContain(id);
    }
  },
);
