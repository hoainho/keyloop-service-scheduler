import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it('bounded tenant admission, reader and other tenant progress, timeout with no checkout held by queued requests', async () => {
  await f.db.c.query('BEGIN');
  await f.db.c.query('SELECT id FROM dealerships WHERE id=$1 FOR UPDATE', [ids.D1]);
  const pending = Array.from({ length: 22 }, (_, i) => f.post(requestBody, 'p' + i));
  try {
    await expect.poll(() => f.pool.totalCount, { timeout: 600, interval: 10 }).toBe(2);
    const excess = await f.post(requestBody, 'overflow');
    expect(excess).toMatchObject({ status: 503, retry: '1' });
    expect(f.pool.totalCount).toBe(2);
    expect((await f.pool.query('SELECT 1 AS value')).rows[0].value).toBe(1);
    const other = await f.listen(ids.D2);
    expect(
      (
        await f.post(
          {
            ...requestBody,
            dealershipId: ids.D2,
            serviceTypeId: ids.S260,
            vehicleId: ids.V21,
            customerId: ids.C21,
          },
          'other',
          other,
        )
      ).status,
    ).toBe(422);
    expect(await Promise.race(pending)).toMatchObject({ status: 503, retry: '1' });
  } finally {
    await f.db.c.query('ROLLBACK');
    await Promise.all(pending);
  }
});
