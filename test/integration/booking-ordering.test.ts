import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { book, ids } from '../helpers/schema-fixture.js';
const f = bookingFixture();
const vehicle2 = { ...requestBody, customerId: ids.C12, vehicleId: ids.V12 };
async function barrier() {
  await f.db.c.query(
    'ALTER DATABASE ' + f.db.db + " SET default_transaction_isolation='repeatable read'",
  );
  await f.db.c.query('DELETE FROM bays WHERE dealership_id=$1 AND id<>$2', [ids.D1, ids.B11]);
  await f.db.c.query(`CREATE SEQUENCE attempts; CREATE SEQUENCE reservations;
 CREATE FUNCTION count_reservation() RETURNS trigger LANGUAGE plpgsql AS $counter$
 BEGIN PERFORM nextval('reservations'); RETURN NEW; END $counter$;
 CREATE TRIGGER count_start BEFORE INSERT ON idempotency_keys FOR EACH ROW EXECUTE FUNCTION count_reservation();
 CREATE TABLE observed(isolation text);
 CREATE FUNCTION pause_writer() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN PERFORM nextval('attempts'); INSERT INTO observed VALUES(current_setting('transaction_isolation'));
 PERFORM pg_advisory_xact_lock(4381); RETURN NEW; END $$;
 CREATE TRIGGER pause BEFORE INSERT ON appointments FOR EACH ROW WHEN (current_setting('application_name')='keyloop-app') EXECUTE FUNCTION pause_writer();
 SELECT pg_advisory_lock(4381)`);
  return (await f.db.c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number;
}
async function waiter(blocker: number, statement = 'INSERT INTO public.appointments%') {
  let pid: number | undefined;
  await expect
    .poll(
      async () => {
        pid = (
          await f.db.c.query(
            "SELECT pid FROM pg_stat_activity WHERE application_name='keyloop-app' AND $1=ANY(pg_blocking_pids(pid)) AND query LIKE $2",
            [blocker, statement],
          )
        ).rows[0]?.pid;
        return pid;
      },
      { timeout: 1400, interval: 10 },
    )
    .toBeTypeOf('number');
  return pid!;
}
it('RC-AFTER-LOCK LOCK-BEFORE-OCCUPANCY NO-INTERNAL-EXCLUSION-RETRY FK-KEY-SHARE-PROGRESS', async () => {
  const owner = await barrier(),
    a = f.post();
  let b;
  try {
    const pid = await waiter(owner);
    await f.db.c.query("SET lock_timeout='300ms'");
    await f.db.c.query("INSERT INTO customers VALUES(gen_random_uuid(),$1,'concurrent-customer')", [
      ids.D1,
    ]);
    b = f.post(vehicle2, 'vehicle2');
    await waiter(pid, 'SELECT timezone%FOR NO KEY UPDATE%');
  } finally {
    try {
      await f.db.c.query('SELECT pg_advisory_unlock(4381)');
    } finally {
      // Even a failed lock assertion must drain both HTTP requests before app.close().
      // The normal path below still checks each original response or rejection.
      await Promise.allSettled([a, b]);
    }
  }
  expect((await a).status).toBe(201);
  expect(await b).toMatchObject({ status: 409, body: { code: 'slot_unavailable' } });
  expect((await f.db.c.query('SELECT isolation FROM observed')).rows).toEqual([
    { isolation: 'read committed' },
  ]);
  expect((await f.db.c.query('SELECT last_value FROM attempts')).rows[0].last_value).toBe('1');
});
it('EXTERNAL-WRITER-RETRY rolls back a genuine exclusion then classifies fresh vehicle occupancy', async () => {
  const owner = await barrier(),
    a = f.post();
  try {
    await waiter(owner);
    await book(f.db.c);
  } finally {
    await f.db.c.query('SELECT pg_advisory_unlock(4381)');
  }
  expect(await a).toMatchObject({ status: 409, body: { code: 'vehicle_conflict' } });
  expect((await f.db.c.query('SELECT is_called,last_value FROM attempts')).rows[0]).toEqual({
    is_called: true,
    last_value: '1',
  });
  expect((await f.db.c.query('SELECT last_value FROM reservations')).rows[0].last_value).toBe('2');
  expect(await f.counts()).toEqual({ appointments: 1, events: 0, keys: 0 });
});
