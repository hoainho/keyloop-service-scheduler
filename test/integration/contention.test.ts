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

it('six process-wide writers across trusted tenants, twenty queued without clients', async () => {
  const tenants = [
    ids.D1,
    ids.D2,
    'dd000000-0000-4000-8000-000000000003',
    'dd000000-0000-4000-8000-000000000004',
  ];
  await f.db.c.query(
    "INSERT INTO dealerships SELECT t,'D-'||t,timezone,weekly_opening_hours FROM dealerships CROSS JOIN unnest($1::uuid[]) t WHERE id=$2",
    [tenants.slice(2), ids.D1],
  );
  const origins = await Promise.all(tenants.map((t) => f.listen(t)));
  await f.db.c.query('BEGIN');
  await f.db.c.query('LOCK TABLE idempotency_keys IN ACCESS EXCLUSIVE MODE');
  const observer = await f.db.connect('observe-admission');
  const blocker = (await f.db.c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const requests: ReturnType<typeof f.post>[] = [];
  try {
    for (const [i, t] of tenants.slice(0, 3).entries()) {
      for (const key of ['global-a', 'global-b'])
        requests.push(f.post({ ...requestBody, dealershipId: t }, key, origins.at(i)));
    }
    await expect
      .poll(
        async () =>
          (
            await observer.query(
              'SELECT count(*)::int n FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',
              [blocker],
            )
          ).rows[0].n,
        { timeout: 800, interval: 10 },
      )
      .toBe(6);
    const overflow = Array.from({ length: 21 }, (_, i) =>
      f.post({ ...requestBody, dealershipId: tenants[3] }, 'queue-' + i, origins.at(3)),
    );
    requests.push(...overflow);
    const begun = performance.now();
    expect(await Promise.race(overflow)).toMatchObject({ status: 503, retry: '1' });
    expect(performance.now() - begun).toBeLessThan(1500);
    expect(f.pool.totalCount).toBe(6);
  } finally {
    await f.db.c.query('ROLLBACK');
    await Promise.all(requests);
  }
});
