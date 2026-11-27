import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { lifecycleFixture } from '../helpers/lifecycle-fixture.js';
import { book, ids, stamp } from '../helpers/schema-fixture.js';
const { f, call, booked, move, cancel, history } = lifecycleFixture();
it('SCOPED-READ-LIST returns the assigned resources and hides foreign IDs on every operation', async () => {
  const id = await booked();
  const foreign = randomUUID();
  await book(f.db.c, {
    id: foreign,
    dealership_id: ids.D2,
    customer_id: ids.C21,
    vehicle_id: ids.V21,
    service_type_id: ids.S260,
    bay_id: ids.B21,
    technician_id: ids.T21,
  });
  const get = await call('/' + id);
  expect(get).toMatchObject({
    status: 200,
    body: {
      appointmentId: id,
      dealershipId: ids.D1,
      customerId: ids.C11,
      vehicleId: ids.V11,
      serviceTypeId: ids.S60,
      version: 1,
      status: 'confirmed',
      bayId: ids.B11,
      technicianId: expect.any(String),
    },
  });
  expect((await call('')).body).toEqual({ appointments: [get.body] });
  const other = await f.listen(ids.D2);
  expect(
    (await call('', 'GET', undefined, undefined, other)).body.appointments.map(
      (a: { appointmentId: string }) => a.appointmentId,
    ),
  ).toEqual([foreign]);
  for (const unseen of [foreign, randomUUID()]) {
    for (const res of [
      await call('/' + unseen),
      await cancel(unseen),
      await move(unseen, '10:00'),
    ]) {
      expect(res).toMatchObject({
        status: 404,
        type: expect.stringContaining('application/problem+json'),
        body: { code: 'object_not_found', alternatives: [], requestId: expect.any(String) },
      });
    }
  }
  expect(await f.counts()).toEqual({ appointments: 2, events: 1, keys: 1 });
});
it('CANCEL-REBOOK retains the first timestamp and frees the slot with a single resulting revision and event', async () => {
  const id = await booked();
  f.setNow(stamp('11:00'));
  const first = await cancel(id);
  expect(first).toMatchObject({
    status: 200,
    body: { appointmentId: id, status: 'cancelled', version: 2, cancelledAt: expect.any(String) },
  });
  expect(await cancel(id)).toEqual(first);
  expect((await call('/' + id)).body).toEqual(first.body);
  expect(await move(id, '12:00', 2)).toMatchObject({ status: 422 });
  f.setNow(stamp('08:00'));
  const replacement = await f.post(undefined, 'replacement');
  expect(replacement.status).toBe(201);
  expect(replacement.body.appointmentId).not.toBe(id);
  expect((await history(id)).map((r) => [r.version, r.status, r.event_type])).toEqual([
    [1, 'confirmed', 'AppointmentConfirmed'],
    [2, 'cancelled', 'AppointmentCancelled'],
  ]);
  expect(await f.counts()).toEqual({ appointments: 2, events: 3, keys: 2 });
});
it('RESCHEDULE-CANCEL-RACE permits only serial histories', async () => {
  const id = await booked();
  const [movement, cancellation] = await Promise.all([move(id, '10:00'), cancel(id)]);
  expect(cancellation.status).toBe(200);
  const moved = movement.status === 200;
  expect([200, 422]).toContain(movement.status);
  expect((await call('/' + id)).body).toMatchObject({
    version: moved ? 3 : 2,
    status: 'cancelled',
    startAt: new Date(stamp(moved ? '10:00' : '09:00')).toISOString(),
  });
  expect((await history(id)).map((r) => r.event_type)).toEqual(
    moved
      ? ['AppointmentConfirmed', 'AppointmentRescheduled', 'AppointmentCancelled']
      : ['AppointmentConfirmed', 'AppointmentCancelled'],
  );
  expect(await f.counts()).toEqual({ appointments: 1, events: moved ? 3 : 2, keys: moved ? 2 : 1 });
});
it('LIFECYCLE-REQUEST rejects an explicit foreign tenant and invalid move inputs before reserving a key', async () => {
  const id = await booked();
  const path = '/' + id + '/reschedule';
  const input = { dealershipId: ids.D1, expectedVersion: 1, startAt: stamp('10:00') };
  for (const [body, key] of [
    [input, undefined],
    [{ ...input, expectedVersion: 0 }, 'key'],
    [{ ...input, serviceTypeId: ids.S90 }, 'key'],
    [{ ...input, startAt: '2026-12-01T10:00:01Z' }, 'key'],
  ] as const) {
    expect(await call(path, 'POST', body, key)).toMatchObject({
      status: 400,
      body: { code: 'invalid_request' },
    });
  }
  expect(await call('?dealershipId=' + ids.D2)).toMatchObject({
    status: 403,
    body: { code: 'tenant_mismatch' },
  });
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
