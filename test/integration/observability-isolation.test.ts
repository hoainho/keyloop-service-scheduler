import { expect, it, vi } from 'vitest';
import { SchedulerMetrics } from '../../src/adapters/observability/metrics.js';
import { buildApp } from '../../src/app.js';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { jwtConfig } from '../helpers/jwt-fixture.js';

const f = bookingFixture();
it('T7-ISOLATION a broken metric observer cannot change a committed booking response', async () => {
  const metrics = new SchedulerMetrics();
  vi.spyOn(metrics.created, 'inc').mockImplementation(() => {
    throw new Error('metric failure');
  });
  const app = buildApp({
    metrics,
    authentication: jwtConfig,
    readiness: { check: async () => true },
    booking: { pool: f.pool, nowNs: () => BigInt(Date.now()) * 1000000n },
  });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    expect(
      (await f.post({ ...requestBody, startAt: '2099-12-01T09:00:00Z' }, 'observer', origin))
        .status,
    ).toBe(201);
    expect((await f.counts()).events).toBe(1);
  } finally {
    await app.close();
  }
});
