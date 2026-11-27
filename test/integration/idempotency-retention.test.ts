import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { stamp } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it('IDEMPOTENCY-RETENTION 24h from creation, preserved across replay, expired key gets a new booking', async () => {
  const first = await f.post();
  expect(first.status).toBe(201);
  const inspect = () =>
    f.db.c.query(
      "SELECT created_at,expires_at,expires_at-created_at = interval '24 hours' AS exact FROM idempotency_keys",
    );
  const original = (await inspect()).rows;
  expect(original).toMatchObject([{ exact: true }]);
  expect(await f.post()).toEqual(first);
  expect((await inspect()).rows).toEqual(original);
  await f.db.c.query(
    "UPDATE idempotency_keys SET created_at=created_at-interval '25 hours',expires_at=expires_at-interval '25 hours'",
  );
  const renewed = await f.post({ ...requestBody, startAt: stamp('12:00') });
  expect(renewed.status).toBe(201);
  expect(renewed.location).not.toBe(first.location);
  expect(await f.counts()).toEqual({ appointments: 2, events: 2, keys: 1 });
});
