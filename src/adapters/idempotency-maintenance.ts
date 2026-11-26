import type pg from 'pg';
import { transaction } from './booking-transaction.js';

export function pruneKeys(pool: pg.Pool) {
  return transaction(pool, performance.now() + 2000, 'maintenance', async (client) => {
    const removed = await client.query(`WITH batch AS (
     SELECT ctid FROM public.idempotency_keys WHERE expires_at<=statement_timestamp()
     ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED
   ) DELETE FROM public.idempotency_keys k USING batch WHERE k.ctid=batch.ctid`);
    const {
      rows: [row],
    } = await client.query<{ stale: boolean }>(`SELECT EXISTS(
      SELECT 1 FROM public.idempotency_keys WHERE expires_at<statement_timestamp()-interval '1 hour'
   ) AS stale`);
    return { removed: removed.rowCount ?? 0, stale: row!.stale };
  });
}
export function startKeyMaintenance(run: () => Promise<void>, startup = run()) {
  let running: Promise<void> | undefined = startup.finally(() => {
    running = undefined;
  });
  const tick = () => {
    if (!running)
      running = run().finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(tick, 3600000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
