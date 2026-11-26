import { bearer, jwtConfig } from './jwt-fixture.js';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createApplicationPool } from '../../src/adapters/postgres.js';
import { loadFiles } from '../../scripts/db/migrations.mjs';
import { ids, stamp, suite } from './schema-fixture.js';

export const requestBody = {
  dealershipId: ids.D1,
  customerId: ids.C11,
  vehicleId: ids.V11,
  serviceTypeId: ids.S60,
  startAt: stamp('09:00'),
};
export function bookingFixture() {
  const db = suite();
  let pool: ReturnType<typeof createApplicationPool>, now: bigint;
  const apps: ReturnType<typeof buildApp>[] = [];
  let base: string;
  const credentials = new Map<string, string>();
  const authorization = (origin = base) => credentials.get(origin) ?? bearer();
  async function listen(dealershipId = ids.D1, subjectId = 'synthetic-subject') {
    const booking = {
      pool,
      nowNs: () => now,
      appointmentId: () => randomUUID().toUpperCase(),
    };
    const app = buildApp({
      readiness: { check: async () => true },
      authentication: jwtConfig,
      booking,
    });
    apps.push(app);
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    credentials.set(origin, bearer({ dealershipId, sub: subjectId }));
    return origin;
  }
  beforeEach(async () => {
    for (const m of (await loadFiles()).slice(1)) await db.c.query(m.up);
    pool = createApplicationPool(db.url);
    now = BigInt(Date.parse(stamp('08:00'))) * 1_000_000n;
    base = await listen();
  });
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
    await pool.end();
  });
  async function post(body: unknown = requestBody, key: string | null = 'test-key', origin = base) {
    const res = await fetch(origin + '/appointments', {
      method: 'POST',
      headers: {
        authorization: authorization(origin),
        'content-type': 'application/json',
        ...(key === null ? {} : { 'idempotency-key': key }),
      },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      location: res.headers.get('location'),
      retry: res.headers.get('retry-after'),
      body: (await res.json()) as {
        appointmentId: string;
        code: string;
        alternatives: { startAt: string; endAt: string }[];
      },
    };
  }
  async function counts() {
    const {
      rows: [row],
    } = await db.c.query(
      'SELECT (SELECT count(*)::int FROM appointments) appointments, (SELECT count(*)::int FROM outbox_events) events, (SELECT count(*)::int FROM idempotency_keys) keys',
    );
    return row;
  }
  return {
    db,
    listen,
    authorization,
    post,
    counts,
    get base() {
      return base;
    },
    get pool() {
      return pool;
    },
    setNow(t: string) {
      now = BigInt(Date.parse(t)) * 1_000_000n;
    },
  };
}
