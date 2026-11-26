import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids } from '../helpers/schema-fixture.js';
const f = bookingFixture();
export async function raceFleet() {
  await f.db.c.query('DELETE FROM bays WHERE dealership_id=$1 AND id<>$2', [ids.D1, ids.B11]);
  await f.db.c.query('DELETE FROM technician_skills WHERE dealership_id=$1 AND technician_id<>$2', [
    ids.D1,
    ids.T11,
  ]);
  return (
    await f.db.c.query(
      "INSERT INTO vehicles SELECT ('fd000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,$1,$2,'race-' || i FROM generate_series(1,10) i RETURNING id",
      [ids.D1, ids.C11],
    )
  ).rows;
}
it('N10 distinct vehicles and keys contest one pair, one committed appointment and event', async () => {
  const vehicles = await raceFleet();
  const responses = await Promise.all(
    vehicles.map((v) => f.post({ ...requestBody, vehicleId: v.id }, 'race-' + v.id)),
  );
  expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
  expect(
    responses.filter((r) => r.status === 409 && r.body.code === 'slot_unavailable'),
  ).toHaveLength(9);
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
