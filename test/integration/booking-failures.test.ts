import { expect, it } from 'vitest';
import { request as httpRequest } from 'node:http';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { book, ids, stamp } from '../helpers/schema-fixture.js';
const f = bookingFixture();

it('single raw key and safe parser errors precede checkout', async () => {
  const send = (json: string, key: string | string[]) =>
    new Promise<{ status?: number | undefined; data: string }>((resolve, reject) => {
      const r = httpRequest(
        f.base + '/appointments',
        {
          method: 'POST',
          headers: {
            authorization: f.authorization(),
            'idempotency-key': key,
            'content-type': 'application/json',
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (s) => {
            data += s;
          });
          res.on('end', () => resolve({ status: res.statusCode, data }));
        },
      );
      r.on('error', reject);
      r.end(json);
    });
  for (const args of [
    ['{"private-canary"', 'a'],
    [JSON.stringify(requestBody), ['a', 'b']],
  ] as const) {
    const r = await send(args[0], typeof args[1] === 'string' ? args[1] : [...args[1]]);
    expect(r.status).toBe(400);
    expect(JSON.parse(r.data)).toMatchObject({
      type: 'urn:keyloop:problem:invalid_request',
      status: 400,
      code: 'invalid_request',
      alternatives: [],
    });
    expect(r.data).not.toContain('private-canary');
  }
  expect(f.pool.totalCount).toBe(0);
  expect((await send(JSON.stringify(requestBody), 'a, b')).status).toBe(201);
});

it('failed allocation releases key and replay ignores later occupancy and status', async () => {
  await f.db.c.query('DELETE FROM bays WHERE dealership_id=$1 AND id<>$2', [ids.D1, ids.B11]);
  await book(f.db.c);
  const body = { ...requestBody, customerId: ids.C12, vehicleId: ids.V12 };
  expect(await f.post(body)).toMatchObject({ status: 409, body: { code: 'slot_unavailable' } });
  await f.db.c.query(
    "UPDATE appointments SET status='cancelled',cancelled_at=statement_timestamp()",
  );
  const booked = await f.post(body);
  expect(booked.status).toBe(201);
  await f.db.c.query(
    "UPDATE appointments SET status='cancelled',cancelled_at=statement_timestamp(),version=version+1 WHERE id=$1",
    [booked.body.appointmentId],
  );
  expect(await f.post(body)).toEqual(booked);
});

it('same-key waiter becomes creator after the first outbox write rolls back', async () => {
  await f.db.c.query(`CREATE SEQUENCE deliveries;
 CREATE FUNCTION fail_first_event() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN IF nextval('deliveries')=1 THEN PERFORM pg_advisory_xact_lock(13073); RAISE EXCEPTION 'first failed'; END IF; RETURN NEW; END $$;
 CREATE TRIGGER hold_event BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION fail_first_event();
 SELECT pg_advisory_lock(13073)`);
  const owner = (await f.db.c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const waiter = (pid: number) =>
    f.db.c
      .query(
        "SELECT pid FROM pg_stat_activity WHERE application_name='keyloop-app' AND $1=ANY(pg_blocking_pids(pid))",
        [pid],
      )
      .then((r) => r.rows[0]?.pid);
  const a = f.post();
  let b;
  try {
    await expect.poll(() => waiter(owner), { timeout: 900, interval: 10 }).toBeTypeOf('number');
    const first = await waiter(owner);
    b = f.post();
    await expect.poll(() => waiter(first), { timeout: 900, interval: 10 }).toBeTypeOf('number');
  } finally {
    await f.db.c.query('SELECT pg_advisory_unlock(13073)');
  }
  expect((await a).status).toBe(500);
  expect((await b)?.status).toBe(201);
  expect(await f.counts()).toEqual({ appointments: 1, keys: 1, events: 1 });
});

it.each([
  ['40P01', 3],
  ['40001', 1],
] as const)('SQLSTATE %s handling is bounded and sanitized', async (code, count) => {
  await f.db.c.query(`CREATE SEQUENCE attempt_count;
 CREATE FUNCTION fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('attempt_count');
 RAISE EXCEPTION 'private-fault' USING ERRCODE='${code}'; END $$;
 CREATE TRIGGER fault BEFORE INSERT ON appointments FOR EACH ROW EXECUTE FUNCTION fault()`);
  const r = await f.post();
  expect(r.status).toBe(503);
  expect(r.retry).toBe('1');
  expect(JSON.stringify(r.body)).not.toMatch(/private-fault|40P01|40001/);
  expect((await f.db.c.query('SELECT last_value FROM attempt_count')).rows[0].last_value).toBe(
    String(count),
  );
  expect(await f.counts()).toEqual({ appointments: 0, keys: 0, events: 0 });
});

it('exhausted alternative snapshot returns bounded 503, then the next request recovers', async () => {
  await book(f.db.c);
  await f.db.c.query(`ALTER TABLE appointments RENAME TO booked;
 CREATE FUNCTION delay_alternatives() RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
 BEGIN IF current_setting('transaction_read_only')='on' THEN PERFORM pg_advisory_xact_lock(1373); END IF;RETURN true;END $$;
 CREATE VIEW appointments AS SELECT * FROM booked WHERE delay_alternatives();
 SELECT pg_advisory_lock(1373)`);
  try {
    const begun = performance.now();
    const r = await f.post();
    expect(r).toMatchObject({
      status: 503,
      retry: '1',
      body: { code: 'dependency_unavailable', alternatives: [] },
    });
    expect(performance.now() - begun).toBeLessThan(1500);
  } finally {
    await f.db.c.query('SELECT pg_advisory_unlock(1373)');
  }
  expect(await f.post()).toMatchObject({ status: 409, body: { code: 'vehicle_conflict' } });
  expect((await f.post({ ...requestBody, startAt: stamp('11:00') })).status).toBe(201);
});
it('key mismatch and exact replay bypass alternatives and scheduling reads', async () => {
  const original = await f.post();
  expect(original.status).toBe(201);
  await f.db.c.query('ALTER TABLE appointments RENAME TO hidden_appointments');
  expect(await f.post()).toEqual(original);
  expect(await f.post({ ...requestBody, startAt: stamp('09:01') })).toMatchObject({
    status: 409,
    body: { code: 'idempotency_conflict', alternatives: [] },
  });
});
it('a saturated pool returns 503 with no key or event', async () => {
  const clients = await Promise.all(Array.from({ length: 10 }, () => f.pool.connect()));
  try {
    expect(await f.post()).toMatchObject({ status: 503, retry: '1' });
  } finally {
    for (const c of clients) c.release();
  }
  expect(await f.counts()).toEqual({ appointments: 0, events: 0, keys: 0 });
});
it('the 4s mutation deadline spans multiple statements and discards outstanding work', async () => {
  await f.db.c.query(`CREATE FUNCTION slow_step() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN PERFORM pg_sleep(2.6);RETURN NEW;END $$;
 CREATE TRIGGER slow_booking BEFORE INSERT ON appointments FOR EACH ROW EXECUTE FUNCTION slow_step();
 CREATE TRIGGER slow_event BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION slow_step()`);
  const begin = performance.now();
  expect(await f.post()).toMatchObject({ status: 503, retry: '1' });
  expect(performance.now() - begin).toBeLessThan(4550);
  await f.db.c.query(
    'DROP TRIGGER slow_event ON outbox_events;DROP TRIGGER slow_booking ON appointments',
  );
  expect(await f.counts()).toEqual({ appointments: 0, events: 0, keys: 0 });
  expect((await f.post()).status).toBe(201);
});
