import { jwtConfig, bearer } from '../helpers/jwt-fixture.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createApplicationPool } from '../../src/adapters/postgres.js';
import { book, ids, stamp, suite } from '../helpers/schema-fixture.js';

const f = suite();
type Offers = { timeZone: string; slots: { startAt: string; endAt: string }[] };
const date = '2026-12-01';
const route = (day = date, service = ids.S60, dealer = ids.D1) =>
  '/dealerships/' + dealer + '/availability?serviceTypeId=' + service + '&date=' + day;
const slots = (...hours: number[]) =>
  hours.map((h) => ({
    startAt: stamp(String(h).padStart(2, '0') + ':00'),
    endAt: stamp(String(h + 1).padStart(2, '0') + ':00'),
  }));

let base: string,
  now: bigint,
  app: ReturnType<typeof buildApp>,
  pool: ReturnType<typeof createApplicationPool>;
beforeEach(async () => {
  now = BigInt(Date.parse(stamp('08:00'))) * 1_000_000n;
  pool = createApplicationPool(f.url);
  const options = {
    readiness: { check: async () => true },
    authentication: jwtConfig,
    availability: { pool, nowNs: () => now },
  };
  app = buildApp(options);
  base = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterEach(async () => {
  await app.close();
  await pool.end();
});
const get = (path = route()) =>
  fetch(base + path, { headers: { authorization: bearer(), 'x-dealership-id': ids.D2 } });
async function body(path = route()) {
  const response = await get(path);
  expect(response.status).toBe(200);
  return response.json() as Promise<Offers>;
}
async function hours(weekday: string, open: number, close: number, zone = 'Europe/London') {
  await f.c.query(
    'UPDATE dealerships SET timezone=$1, weekly_opening_hours=jsonb_set(weekly_opening_hours,ARRAY[$2::text],$3::jsonb) WHERE id=$4',
    [zone, weekday, JSON.stringify([[open, close]]), ids.D1],
  );
}
async function oneTechnician() {
  await f.c.query('DELETE FROM technician_skills WHERE service_type_id=$1 AND technician_id=$2', [
    ids.S60,
    ids.T12,
  ]);
}

it('AVAILABILITY-GET serves a complete grid with exact injected-now boundary and confirmed microsecond occupancy', async () => {
  await hours('tue', 540, 780);
  await oneTechnician();
  await book(f.c, {
    start_at: '2026-12-01T09:00:00.000001Z',
    end_at: '2026-12-01T10:00:00.000001Z',
  });
  await book(f.c, {
    start_at: stamp('11:00'),
    end_at: stamp('12:00'),
    status: 'cancelled',
    cancelled_at: stamp('08:00'),
  });
  now = BigInt(Date.parse(stamp('11:00'))) * 1_000_000n;
  expect(await body()).toEqual({ timeZone: 'Europe/London', slots: slots(11, 12) });
  now += 1n;
  expect((await body()).slots).toEqual(slots(12));
  now = 0n;
  expect((await body()).slots).toEqual(slots(11, 12));
  await f.c.query(
    "UPDATE appointments SET start_at=start_at - interval '1 microsecond', end_at=end_at - interval '1 microsecond' WHERE status='confirmed'",
  );
  expect((await body()).slots).toEqual(slots(10, 11, 12));
});

it('AVAILABILITY-CAPACITY requires both a qualified free technician and a free bay', async () => {
  await hours('tue', 540, 600);
  await f.c.query('DELETE FROM bays WHERE dealership_id=$1 AND id<>$2', [ids.D1, ids.B11]);
  await book(f.c);
  expect((await body()).slots).toEqual([]);
  await f.c.query('DELETE FROM appointments');
  expect((await body()).slots).toEqual(slots(9));
  await f.c.query('DELETE FROM technician_skills WHERE service_type_id=$1', [ids.S60]);
  expect((await body()).slots).toEqual([]);
});

it('AVAILABILITY-ZONE returns elapsed slots across the Lord Howe half-hour gap', async () => {
  now = 0n;
  await hours('sun', 60, 240, 'Australia/Lord_Howe');
  expect(await body(route('2024-10-06'))).toEqual({
    timeZone: 'Australia/Lord_Howe',
    slots: [
      { startAt: '2024-10-05T14:30:00Z', endAt: '2024-10-05T15:30:00Z' },
      { startAt: '2024-10-05T15:30:00Z', endAt: '2024-10-05T16:30:00Z' },
    ],
  });
});

it('AVAILABILITY-PORT rejects malformed canonical resource IDs and nonpositive occupancy from the storage boundary', async () => {
  await f.c.query(`ALTER TABLE bays RENAME TO bay_data;
    CREATE VIEW bays AS SELECT upper(id::text) AS id, dealership_id FROM bay_data`);
  await problem(route(), 500);
  await f.c.query('DROP VIEW bays; ALTER TABLE bay_data RENAME TO bays');
  await book(f.c);
  await f.c.query(`ALTER TABLE appointments RENAME TO booked_data;
    CREATE VIEW appointments AS SELECT dealership_id,status,during,bay_id,technician_id,vehicle_id,start_at,start_at AS end_at FROM booked_data`);
  await problem(route(), 500);
});

async function problem(path: string, status: number) {
  const response = await get(path);
  expect(response.status).toBe(status);
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  const doc = (await response.json()) as Record<string, unknown>;
  expect(doc).toEqual({
    type: expect.any(String),
    title: expect.any(String),
    detail: expect.any(String),
    status,
    instance: expect.any(String),
    requestId: expect.any(String),
    code: expect.any(String),
    alternatives: [],
  });
  expect(JSON.stringify(doc)).not.toMatch(/SELECT|postgres|password|error at|stack|not-a-uuid/i);
  return { doc, response };
}
it('AVAILABILITY-SCOPE rejects malformed inputs, denies tenant overrides and hides foreign objects', async () => {
  for (const path of [
    route('2026-02-29'),
    route('2026-12-01T00:00:00Z'),
    route(date, 'not-a-uuid'),
    route(date, ids.S60, 'not-a-uuid'),
    route() + '&date=' + date,
    route().split('&date=')[0]!,
  ])
    await problem(path, 400);
  await problem(route(date, ids.S260, ids.D2), 403);
  const foreign = (await problem(route(date, ids.S260), 404)).doc;
  const absent = (await problem(route(date, ids.V11), 404)).doc;
  expect({ ...foreign, requestId: null, instance: null }).toEqual({
    ...absent,
    requestId: null,
    instance: null,
  });
});

async function lockedReader(reader: number, settled: () => boolean) {
  const limit = performance.now() + 3500;
  let blocked = false;
  while (!settled() && performance.now() < limit) {
    const locks = await f.c.query(
      'SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked',
      [reader],
    );
    if (locks.rows[0].blocked) {
      blocked = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(blocked, 'reader reached the occupancy barrier on its own backend').toBe(true);
}

it('AVAILABILITY-SNAPSHOT returns one catalog and occupancy generation across a committed writer', async () => {
  await hours('tue', 540, 720);
  await oneTechnician();
  const reader = Number((await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  const writer = Number((await f.c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  expect(reader).not.toBe(writer);
  await f.c.query('BEGIN');
  let reply: Promise<Response> | undefined;
  try {
    await f.c.query('LOCK TABLE appointments IN ACCESS EXCLUSIVE MODE');
    let settled = false;
    reply = get().finally(() => {
      settled = true;
    });
    await lockedReader(reader, () => settled);
    console.log('observed occupancy lock', { reader, writer });
    await hours('tue', 660, 720);
    await book(f.c);
    await f.c.query('COMMIT');
    const first = await reply;
    expect(first.status).toBe(200);
    expect(((await first.json()) as Offers).slots).toEqual(slots(9, 10, 11));
    expect((await body()).slots).toEqual(slots(11));
  } finally {
    await f.c.query('ROLLBACK');
    await reply;
  }
});

it('AVAILABILITY-READONLY runs catalog reads in an explicitly read-only transaction', async () => {
  await f.c.query(`ALTER TABLE dealerships RENAME TO dealership_data;
    CREATE VIEW dealerships AS SELECT id, CASE WHEN current_setting('transaction_read_only')='on'
      THEN timezone ELSE 'unusable zone' END timezone, weekly_opening_hours FROM dealership_data`);
  expect((await body()).timeZone).toBe('Europe/London');
});

it('AVAILABILITY-ERROR handles invalid stored configuration and bounded database waits with a clean retry', async () => {
  await hours('tue', 540, 720, 'invalid zone');
  await problem(route(), 500);
  await hours('tue', 540, 720);
  await f.c.query('BEGIN');
  try {
    await f.c.query('LOCK TABLE appointments IN ACCESS EXCLUSIVE MODE');
    const started = performance.now();
    const { response } = await problem(route(), 503);
    expect(performance.now() - started).toBeLessThan(5300);
    expect(response.headers.get('retry-after')).toMatch(/^[1-9]\d*$/);
  } finally {
    await f.c.query('ROLLBACK');
  }
  expect((await body()).slots).toEqual(slots(9, 10, 11));
});

it('AVAILABILITY-DATE rejects a dealership-local date skipped by its time zone', async () => {
  await hours('fri', 540, 720, 'Pacific/Apia');
  await problem(route('2011-12-30'), 400);
});

it('AVAILABILITY-POOL bounds checkout and removes the waiter when all ten sessions are held', async () => {
  const held = await Promise.all(Array.from({ length: 10 }, () => pool.connect()));
  try {
    const started = performance.now();
    await problem(route(), 503);
    expect(performance.now() - started).toBeLessThan(5300);
    expect(pool.waitingCount).toBe(0);
  } finally {
    for (const client of held) client.release();
  }
  expect((await body()).slots).toHaveLength(8);
});

it('AVAILABILITY-INTERNAL conceals unexpected SQL faults with a sanitized 500', async () => {
  await f.c.query(`ALTER TABLE service_types RENAME TO services_data;
    CREATE VIEW service_types AS SELECT id, dealership_id, minutes/(minutes-minutes) AS minutes FROM services_data`);
  await problem(route(), 500);
});
it('AVAILABILITY-DEMO presents the actual open oil grid, occupied inspection technician and closed Saturday', async () => {
  await f.c.query('DELETE FROM technician_skills WHERE service_type_id=$1 AND technician_id<>$2', [
    ids.S30,
    ids.T11,
  ]);
  await book(f.c);
  const exec = promisify(execFile);
  for (const [scenario, count, first] of [
    ['oil', 8, stamp('09:00')],
    ['inspection', 14, stamp('10:00')],
    ['saturday', 0, 'Closed day'],
  ] as const) {
    const { stdout } = await exec(process.execPath, ['scripts/demo-availability.mjs', scenario], {
      env: { ...process.env, API_URL: base, DEMO_AUTHORIZATION: bearer() },
    });
    expect(stdout).toContain('HTTP 200');
    expect(stdout).toContain(count + ' slots');
    expect(stdout).toContain(first);
    console.log(stdout.trim());
  }
  const output = process.env.KEYLOOP_T3_RECORD_TO;
  if (output) {
    const { stdout, stderr } = await exec(
      'python3',
      ['tools/media/capture_terminal.py', 'docs/evidence/T3/availability.tape', output],
      { env: { ...process.env, API_URL: base, DEMO_AUTHORIZATION: bearer() }, timeout: 150_000 },
    );
    console.log(stdout, stderr);
  }
}, 180_000);

it('AVAILABILITY-DISCONNECT returns 503 after the checked-out reader loses its database connection', async () => {
  const reader = Number((await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  await f.c.query('BEGIN');
  let pending: Promise<Response> | undefined;
  try {
    await f.c.query('LOCK TABLE appointments IN ACCESS EXCLUSIVE MODE');
    let done = false;
    pending = get().finally(() => {
      done = true;
    });
    await lockedReader(reader, () => done);
    expect(
      (await f.c.query('SELECT pg_terminate_backend($1) AS terminated', [reader])).rows,
    ).toEqual([{ terminated: true }]);
    expect((await pending).status).toBe(503);
  } finally {
    await f.c.query('ROLLBACK');
    await pending;
  }
  expect((await body()).slots).toHaveLength(8);
});

it('AVAILABILITY-TENANT reads only local confirmed occupancy when another dealership books the same instant', async () => {
  await book(f.c, {
    dealership_id: ids.D2,
    customer_id: ids.C21,
    vehicle_id: ids.V21,
    service_type_id: ids.S260,
    technician_id: ids.T21,
    bay_id: ids.B21,
  });
  expect((await body()).slots).toEqual(slots(9, 10, 11, 12, 13, 14, 15, 16));
});
