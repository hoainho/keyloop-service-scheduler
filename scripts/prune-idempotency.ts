import { createApplicationPool } from '../src/adapters/postgres.js';
import { pruneKeys } from '../src/adapters/idempotency-maintenance.js';
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL required');
const pool = createApplicationPool(url);
try {
  console.log(JSON.stringify(await pruneKeys(pool)));
} catch {
  console.error('Idempotency maintenance unavailable');
  process.exitCode = 1;
} finally {
  await pool.end();
}
