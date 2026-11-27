import { expect, it } from 'vitest';
import { bookingFixture } from '../helpers/booking-fixture.js';
import { pruneKeys } from '../../src/adapters/idempotency-maintenance.js';
const f = bookingFixture();
it('IDEMPOTENCY-RETENTION prunes <=500 in expiry order, skips a locked expired key, preserves active replay', async () => {
  const original = await f.post();
  expect(original.status).toBe(201);
  await f.db.c
    .query(`INSERT INTO idempotency_keys(dealership_id,subject_id,operation,key,fingerprint,created_at,expires_at)
 SELECT dealership_id,subject_id,operation,'expired-' || i,fingerprint,created_at-interval '27 hours',expires_at-interval '27 hours'
 FROM idempotency_keys CROSS JOIN generate_series(1,502) i`);
  await f.db.c.query('BEGIN');
  try {
    await f.db.c.query("SELECT * FROM idempotency_keys WHERE key='expired-1' FOR UPDATE");
    const begin = performance.now();
    expect(await pruneKeys(f.pool)).toEqual({ removed: 500, stale: true });
    expect(performance.now() - begin).toBeLessThan(2000);
    expect(await pruneKeys(f.pool)).toEqual({ removed: 1, stale: true });
    expect(await f.post()).toEqual(original);
  } finally {
    await f.db.c.query('ROLLBACK');
  }
  expect(await pruneKeys(f.pool)).toEqual({ removed: 1, stale: false });
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
