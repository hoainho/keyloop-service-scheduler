import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids, stamp } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it('strict body, trusted dealership and key errors precede checkout', async () => {
  for (const body of [
    null,
    [],
    {},
    { ...requestBody, subjectId: 'attempt' },
    { ...requestBody, bayId: ids.B11 },
    { ...requestBody, vehicleId: 1 },
  ]) {
    expect(await f.post(body)).toMatchObject({
      status: 400,
      body: { code: 'invalid_request', alternatives: [] },
    });
  }
  expect(await f.post(requestBody, null)).toMatchObject({ status: 400 });
  expect(await f.post({ ...requestBody, dealershipId: ids.D2 })).toMatchObject({ status: 403 });
  expect(f.pool.totalCount).toBe(0);
});
it('scoped catalog, ownership, past and local hours failures leave no rows', async () => {
  for (const [patch, status] of [
    [{ customerId: ids.C21 }, 404],
    [{ vehicleId: ids.V21 }, 404],
    [{ serviceTypeId: ids.S260 }, 404],
    [{ vehicleId: ids.V12 }, 422],
    [{ startAt: stamp('07:00') }, 422],
    [{ startAt: stamp('16:30') }, 422],
  ] as const) {
    expect((await f.post({ ...requestBody, ...patch })).status).toBe(status);
  }
  expect(await f.counts()).toEqual({ appointments: 0, events: 0, keys: 0 });
});
it('201 persists links and accepts an off-grid whole minute', async () => {
  const r = await f.post({ ...requestBody, startAt: stamp('09:07') });
  expect(r.status).toBe(201);
  expect(r.location).toBe('/appointments/' + r.body.appointmentId);
  expect((await f.db.c.query('SELECT * FROM appointments')).rows).toMatchObject([
    {
      id: r.body.appointmentId,
      dealership_id: ids.D1,
      customer_id: ids.C11,
      vehicle_id: ids.V11,
      technician_id: ids.T11,
      bay_id: ids.B11,
      service_type_id: ids.S60,
      start_at: new Date(stamp('09:07')),
      end_at: new Date(stamp('10:07')),
    },
  ]);
});

it('uses the dealership local date and elapsed UTC duration across a half-hour DST change', async () => {
  f.setNow('2024-10-04T00:00:00Z');
  await f.db.c.query(
    `UPDATE dealerships SET timezone='Australia/Lord_Howe',
    weekly_opening_hours=jsonb_set(weekly_opening_hours,'{sun}','[[60,240]]') WHERE id=$1`,
    [ids.D1],
  );
  const r = await f.post({ ...requestBody, startAt: '2024-10-05T14:45:00Z' });
  expect(r.status).toBe(201);
  expect((await f.db.c.query('SELECT start_at,end_at FROM appointments')).rows).toEqual([
    {
      start_at: new Date('2024-10-05T14:45:00Z'),
      end_at: new Date('2024-10-05T15:45:00Z'),
    },
  ]);
});

it('fails closed before checkout when the trusted server context is malformed', async () => {
  for (const [dealer, subject] of [
    [ids.D1, ''],
    [ids.D1, 's'.repeat(129)],
    [ids.D1, 's\u0001x'],
    ['unconfigured', 'demo'],
  ] as const) {
    const result = await f.post(requestBody, 'invalid-scope', await f.listen(dealer, subject));
    expect(result).toMatchObject({
      status: 500,
      body: { code: 'internal_error', alternatives: [] },
    });
    expect(f.pool.totalCount).toBe(0);
  }
});
