import { expect, it, vi } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids, book } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it('fresh read-only RR alternatives after rollback see a later commit and stop after seven dates', async () => {
  await book(f.db.c);
  await f.db.c.query(`ALTER TABLE appointments RENAME TO persisted_appointments;
 CREATE FUNCTION capture_phase() RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
 BEGIN IF current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read' THEN PERFORM pg_advisory_xact_lock(4892); END IF; RETURN true; END $$;
 CREATE VIEW appointments AS SELECT * FROM persisted_appointments WHERE capture_phase();
 SELECT pg_advisory_lock(4892)`);
  // Gate the second real checkout before its BEGIN, then publish new vehicle occupancy.
  const connect = f.pool.connect.bind(f.pool);
  let checkouts = 0;
  vi.spyOn(f.pool, 'connect').mockImplementation(async () => {
    const client = await connect();
    if (++checkouts === 2) {
      await f.db.c.query(
        "INSERT INTO persisted_appointments(id,dealership_id,customer_id,vehicle_id,service_type_id,technician_id,bay_id,duration_minutes,start_at,end_at) SELECT gen_random_uuid(),dealership_id,customer_id,vehicle_id,service_type_id,technician_id,bay_id,duration_minutes,start_at+interval '1 hour',end_at+interval '1 hour' FROM persisted_appointments",
      );
    }
    return client;
  });
  const pending = f.post();
  try {
    await expect
      .poll(
        async () =>
          (
            await f.db.c.query(
              "SELECT count(*)::int n FROM pg_stat_activity WHERE application_name='keyloop-app' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
            )
          ).rows[0].n,
        { timeout: 650, interval: 8 },
      )
      .toBe(1);
    expect((await f.db.c.query('SELECT count(*)::int n FROM idempotency_keys')).rows[0].n).toBe(0);
  } finally {
    await f.db.c.query('SELECT pg_advisory_unlock(4892)');
  }
  const r = await pending;
  expect(r).toMatchObject({ status: 409, body: { code: 'vehicle_conflict' } });
  expect(r.body.alternatives.map((s: { startAt: string }) => s.startAt)).toEqual(
    [11, 12, 13].map((h) => '2026-12-01T' + h + ':00:00Z'),
  );
  await f.db.c.query(
    "UPDATE dealerships SET weekly_opening_hours=jsonb_set(weekly_opening_hours,'{tue}','[[540,600]]') WHERE id=$1",
    [ids.D1],
  );
  await f.db.c.query(
    'UPDATE dealerships SET weekly_opening_hours=weekly_opening_hours || \'{"mon":[],"wed":[],"thu":[],"fri":[]}\'::jsonb WHERE id=$1',
    [ids.D1],
  );
  expect(await f.post(requestBody, 'next')).toMatchObject({
    status: 409,
    body: { alternatives: [], searchThrough: '2026-12-07' },
  });
});
