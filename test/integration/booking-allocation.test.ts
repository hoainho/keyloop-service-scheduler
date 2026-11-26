import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it.each([true, false])('SCARCE-SKILL-ORDER oil first %s', async (oilFirst) => {
  await f.db.c.query(
    'DELETE FROM technician_skills WHERE dealership_id=$1 AND NOT ((technician_id=$2 AND service_type_id IN ($3,$4)) OR (technician_id=$5 AND service_type_id=$3))',
    [ids.D1, ids.T11, ids.S60, ids.S30, ids.T12],
  );
  const oil = requestBody,
    inspection = {
      ...requestBody,
      customerId: ids.C12,
      vehicleId: ids.V12,
      serviceTypeId: ids.S30,
    };
  for (const b of oilFirst ? [oil, inspection] : [inspection, oil])
    expect((await f.post(b, b.serviceTypeId)).status).toBe(201);
  expect(
    (
      await f.db.c.query(
        'SELECT technician_id,service_type_id FROM appointments ORDER BY technician_id',
      )
    ).rows,
  ).toEqual([
    { technician_id: ids.T11, service_type_id: ids.S30 },
    { technician_id: ids.T12, service_type_id: ids.S60 },
  ]);
});
