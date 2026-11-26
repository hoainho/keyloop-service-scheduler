import { beforeEach, afterEach } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createApplicationPool } from '../../src/adapters/postgres.js';
import { loadFiles } from '../../scripts/db/migrations.mjs';
import { suite, ids, stamp } from './schema-fixture.js';
import { jwtConfig } from './jwt-fixture.js';

export function tenantFixture() {
  const db = suite();
  let pool: ReturnType<typeof createApplicationPool>, app: ReturnType<typeof buildApp>;
  let time = 0;
  beforeEach(async () => {
    for (const migration of (await loadFiles()).slice(1)) await db.c.query(migration.up);
    pool = createApplicationPool(db.url);
    time = Math.ceil(Date.now() / 60000) * 60000;
    const nowNs = () => BigInt(Date.parse(stamp('08:00'))) * 1000000n;
    const options = {
      readiness: { check: async () => true },
      authentication: { ...jwtConfig, now: () => time },
      booking: { pool, scope: { dealershipId: ids.D1, subjectId: 'synthetic-subject' }, nowNs },
      availability: { pool, dealershipId: ids.D1, nowNs },
    };
    app = buildApp(options);
  });
  afterEach(async () => {
    await app.close();
    await pool.end();
  });
  return {
    db,
    get app() {
      return app;
    },
    get pool() {
      return pool;
    },
    get now() {
      return time;
    },
    advance(ms: number) {
      time += ms;
    },
  };
}
