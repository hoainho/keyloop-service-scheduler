import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it('VEHICLE-CONFLICT excludes occupied vehicle times even with a free pair', async () => {
  expect((await f.post()).status).toBe(201);
  const conflict = await f.post(requestBody, 'retry');
  expect(conflict).toMatchObject({ status: 409, body: { code: 'vehicle_conflict' } });
  expect(conflict.body.alternatives.map((a: { startAt: string }) => a.startAt)).toEqual(
    [10, 11, 12].map((h) => '2026-12-01T' + h + ':00:00Z'),
  );
  expect(
    (await f.post({ ...requestBody, customerId: ids.C12, vehicleId: ids.V12 }, 'other')).status,
  ).toBe(201);
  expect(await f.counts()).toEqual({ appointments: 2, events: 2, keys: 2 });
});
