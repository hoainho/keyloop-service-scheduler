import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { lifecycleFixture } from '../helpers/lifecycle-fixture.js';
import { requestBody } from '../helpers/booking-fixture.js';
import { ids, stamp, book } from '../helpers/schema-fixture.js';
const { f, call, booked, move, cancel, history } = lifecycleFixture();
it('MOVE-REPLAY scopes source and target before key lookup and replays normalized payload before checking version', async () => {
  const id = await booked();
  const first = await move(id, '09:30');
  expect(first).toMatchObject({ status: 200, body: { appointmentId: id } });
  expect(await move(id, '10:00', 2, 'next')).toMatchObject({ status: 200 });
  const path = '/' + id + '/reschedule';
  const body = {
    startAt: '2026-12-01T10:30:00+01:00',
    expectedVersion: 1,
    dealershipId: ids.D1.toUpperCase(),
  };
  expect(await call('/' + id.toUpperCase() + '/reschedule', 'POST', body, 'move')).toEqual(first);
  expect(await move(id, '11:00')).toMatchObject({
    status: 409,
    body: { code: 'idempotency_conflict', alternatives: [] },
  });
  expect(await move(randomUUID(), '09:30')).toMatchObject({
    status: 404,
    body: { code: 'object_not_found' },
  });
  expect(await call(path, 'POST', { ...body, dealershipId: ids.D2 }, 'move')).toMatchObject({
    status: 403,
    body: { code: 'tenant_mismatch' },
  });
  expect(
    await call(path, 'POST', body, 'move', await f.listen(ids.D1, 'other-subject')),
  ).toMatchObject({ status: 409, body: { code: 'version_conflict' } });
  expect(await f.counts()).toEqual({ appointments: 1, events: 3, keys: 3 });
});
it('DISTINCT-KEY-RACE same expectedVersion admits precisely one move and one resulting snapshot', async () => {
  const id = await booked();
  const result = await Promise.all([move(id, '10:00', 1, 'first'), move(id, '11:00', 1, 'second')]);
  expect(result.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(result.find((r) => r.status === 409)?.body.code).toBe('version_conflict');
  expect((await history(id)).map((r) => [r.version, r.event_type])).toEqual([
    [1, 'AppointmentConfirmed'],
    [2, 'AppointmentRescheduled'],
  ]);
  expect(await f.counts()).toEqual({ appointments: 1, events: 2, keys: 2 });
});
it('MOVE-CONFLICT-ALTERNATIVES excludes only the source and keeps other reservations for its vehicle busy', async () => {
  const source = await f.post({ ...requestBody, startAt: stamp('10:00') });
  expect(source.status).toBe(201);
  const id = source.body.appointmentId;
  expect((await call('/' + id)).body).toMatchObject({
    technicianId: ids.T11,
    bayId: ids.B11,
  });
  await book(f.db.c, { technician_id: ids.T12, bay_id: ids.B12 });
  const persisted =
    'SELECT id,vehicle_id,technician_id,bay_id,start_at,end_at,status,version FROM appointments ORDER BY start_at';
  const before = (await f.db.c.query(persisted)).rows;
  const counts = await f.counts();
  const result = await move(id, '09:00');
  expect(result).toMatchObject({ status: 409, body: { code: 'vehicle_conflict' } });
  expect.soft(result.body.alternatives, 'M05: the source interval is eligible').toContainEqual({
    startAt: stamp('10:00'),
    endAt: stamp('11:00'),
  });
  expect
    .soft(result.body.alternatives, 'M06: the other vehicle reservation is busy')
    .not.toContainEqual({
      startAt: stamp('09:00'),
      endAt: stamp('10:00'),
    });
  expect((await f.db.c.query(persisted)).rows).toEqual(before);
  expect(await f.counts()).toEqual(counts);
  expect((await history(id)).map((r) => [r.version, r.event_type])).toEqual([
    [1, 'AppointmentConfirmed'],
  ]);
  console.log('conflict alternatives', result.status, result.body.code, result.body.alternatives);
  console.log('unchanged committed reservations', before);
});
it('ORIGINAL-DURATION-AND-LINEAGE keeps 60 after a later 90-minute catalog version', async () => {
  const id = await booked();
  const service = randomUUID();
  await f.db.c.query(
    'INSERT INTO service_types SELECT $1,dealership_id,name,90 FROM service_types WHERE id=$2',
    [service, ids.S60],
  );
  await f.db.c.query(
    'INSERT INTO technician_skills SELECT dealership_id,technician_id,$1 FROM technician_skills WHERE service_type_id=$2',
    [service, ids.S60],
  );
  expect((await move(id, '09:30')).status).toBe(200);
  const current = await call('/' + id);
  expect(current.body).toMatchObject({
    appointmentId: id,
    customerId: ids.C11,
    vehicleId: ids.V11,
    serviceTypeId: ids.S60,
    version: 2,
    durationMinutes: 60,
    startAt: new Date(stamp('09:30')).toISOString(),
    endAt: new Date(stamp('10:30')).toISOString(),
  });
  expect((await cancel(id)).status).toBe(200);
  const rows = await history(id);
  expect(
    rows.map((r) => [
      r.version,
      r.status,
      r.start_at.toISOString(),
      r.duration_minutes,
      r.service_type_id,
      r.event_type,
    ]),
  ).toEqual([
    [1, 'confirmed', new Date(stamp('09:00')).toISOString(), 60, ids.S60, 'AppointmentConfirmed'],
    [2, 'confirmed', new Date(stamp('09:30')).toISOString(), 60, ids.S60, 'AppointmentRescheduled'],
    [3, 'cancelled', new Date(stamp('09:30')).toISOString(), 60, ids.S60, 'AppointmentCancelled'],
  ]);
});
it.each(['commit', 'external conflict', 'crash'] as const)(
  'COMMITTED-SINGLE-INTERVAL %s samples an independent session at a real writer barrier',
  async (outcome) => {
    const id = await booked();
    const observer = await f.db.connect('interval-observer');
    const stage =
      outcome === 'external conflict'
        ? 'BEFORE UPDATE ON appointments'
        : 'BEFORE INSERT ON outbox_events';
    await f.db.c
      .query(`CREATE FUNCTION pause_move() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(5731); RETURN NEW; END $$;
  CREATE TRIGGER pause_move ${stage} FOR EACH ROW EXECUTE FUNCTION pause_move(); SELECT pg_advisory_lock(5731)`);
    const owner = (await f.db.c.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    const observe = async (hm: string) => {
      const rows = await observer.query(
        "SELECT id,start_at FROM appointments WHERE vehicle_id=$1 AND status='confirmed' ORDER BY start_at",
        [ids.V11],
      );
      expect(rows.rows).toEqual([{ id, start_at: new Date(stamp(hm)) }]);
    };
    await observe('09:00');
    const pending = move(id, '11:00');
    try {
      const waiter = async () =>
        (
          await observer.query(
            "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND application_name='keyloop-app' AND $1=ANY(pg_blocking_pids(pid))",
            [owner],
          )
        ).rows[0]?.pid;
      await expect.poll(waiter, { timeout: 1350, interval: 10 }).toBeTypeOf('number');
      await observe('09:00');
      if (outcome === 'crash')
        expect(
          (await observer.query('SELECT pg_terminate_backend($1) stopped', [await waiter()]))
            .rows[0].stopped,
        ).toBe(true);
      if (outcome === 'external conflict') {
        await book(observer, {
          customer_id: ids.C12,
          vehicle_id: ids.V12,
          start_at: stamp('11:00'),
          end_at: stamp('12:00'),
          technician_id: ids.T11,
          bay_id: ids.B11,
        });
        await book(observer, {
          customer_id: ids.C11,
          vehicle_id: ids.V11,
          start_at: stamp('11:00'),
          end_at: stamp('12:00'),
          technician_id: ids.T12,
          bay_id: ids.B12,
        });
      }
    } finally {
      await f.db.c.query('SELECT pg_advisory_unlock(5731)');
    }
    const result = await pending;
    if (outcome === 'external conflict') {
      expect(result).toMatchObject({ status: 409, body: { code: 'vehicle_conflict' } });
      expect(result.body.alternatives.length).toBeGreaterThan(0);
      expect(
        result.body.alternatives.every(
          (s: { startAt: string }) => Date.parse(s.startAt) >= Date.parse(stamp('12:00')),
        ),
      ).toBe(true);
      expect(
        (
          await observer.query(
            "SELECT start_at FROM appointments WHERE id=$1 AND status='confirmed'",
            [id],
          )
        ).rows,
      ).toEqual([{ start_at: new Date(stamp('09:00')) }]);
    } else {
      expect(result.status).toBe(outcome === 'commit' ? 200 : 503);
      await observe(outcome === 'commit' ? '11:00' : '09:00');
    }
    expect((await history(id)).map((r) => r.version)).toEqual(outcome === 'commit' ? [1, 2] : [1]);
    const n = outcome === 'commit' ? 2 : 1;
    expect(await f.counts()).toEqual({
      appointments: outcome === 'external conflict' ? 3 : 1,
      keys: n,
      events: n,
    });
  },
);
it('MOVE-LOCK-TIMEOUT leaves the original interval and rolls back the reservation', async () => {
  const id = await booked();
  await f.db.c.query('BEGIN');
  try {
    await f.db.c.query('SELECT id FROM appointments WHERE id=$1 FOR UPDATE', [id]);
    expect(await move(id, '11:00')).toMatchObject({
      status: 503,
      body: { code: 'dependency_unavailable' },
    });
  } finally {
    await f.db.c.query('ROLLBACK');
  }
  expect((await history(id)).map((r) => r.version)).toEqual([1]);
  expect((await call('/' + id)).body).toMatchObject({
    status: 'confirmed',
    version: 1,
    startAt: new Date(stamp('09:00')).toISOString(),
  });
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
it('MOVE-FAILED-RECEIPT rolls back the updated interval, revision, event and key', async () => {
  const id = await booked();
  await f.db.c.query(
    "ALTER TABLE idempotency_keys ADD CONSTRAINT fail_move_receipt CHECK (operation <> 'reschedule' OR response IS NULL)",
  );
  expect(await move(id, '10:00')).toMatchObject({ status: 500, body: { code: 'internal_error' } });
  expect((await call('/' + id)).body).toMatchObject({
    startAt: new Date(stamp('09:00')).toISOString(),
    version: 1,
  });
  expect((await history(id)).map((r) => r.version)).toEqual([1]);
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
  await f.db.c.query('ALTER TABLE idempotency_keys DROP CONSTRAINT fail_move_receipt');
  expect((await move(id, '10:00')).status).toBe(200);
});
it('MOVE-RC-AND-LOCK-ORDER reserves the key then locks dealership before the scoped appointment', async () => {
  await f.db.c.query(
    'ALTER DATABASE ' + f.db.db + " SET default_transaction_isolation='repeatable read'",
  );
  const id = await booked();
  await f.db.c.query(`CREATE TABLE isolation_probe(value text);
  CREATE FUNCTION record_isolation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO isolation_probe VALUES(current_setting('transaction_isolation')); RETURN NEW; END $$;
  CREATE TRIGGER record_isolation BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION record_isolation();`);
  const holder = await f.db.connect('row-holder');
  await holder.query('BEGIN');
  await holder.query('SELECT id FROM appointments WHERE id=$1 FOR NO KEY UPDATE', [id]);
  const holderPid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const moving = move(id, '10:00');
  const waiting = (blocker: number) =>
    f.db.c
      .query(
        "SELECT pid,query FROM pg_stat_activity WHERE datname=current_database() AND application_name='keyloop-app' AND $1=ANY(pg_blocking_pids(pid))",
        [blocker],
      )
      .then((r) => r.rows[0]);
  let cancelling;
  try {
    await expect
      .poll(() => waiting(holderPid), { timeout: 1200, interval: 10 })
      .toMatchObject({ query: expect.stringMatching(/for (?:no key )?update/i) });
    const writer = (await waiting(holderPid))!.pid;
    cancelling = cancel(id);
    await expect
      .poll(() => waiting(writer), { timeout: 1200, interval: 10 })
      .toMatchObject({ query: expect.stringMatching(/dealerships.*for no key update/is) });
  } finally {
    await holder.query('ROLLBACK');
  }
  expect((await moving).status).toBe(200);
  expect((await cancelling)?.status).toBe(200);
  expect((await f.db.c.query('SELECT value FROM isolation_probe')).rows).toEqual([
    { value: 'read committed' },
    { value: 'read committed' },
  ]);
});

it('MOVE-FUTURE-START rejects the clock boundary and leaves the old interval reserved', async () => {
  const id = await booked();
  f.setNow(stamp('10:00'));
  expect(await move(id, '10:00')).toMatchObject({ status: 422, body: { code: 'past_start' } });
  expect((await call('/' + id)).body).toMatchObject({
    version: 1,
    startAt: new Date(stamp('09:00')).toISOString(),
  });
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
