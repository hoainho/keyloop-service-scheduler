import pg from 'pg';
import { poolAcquired } from './observability/observers.js';
import { BookingFailure } from '../application/booking.js';
export const unavailable = () => new BookingFailure('dependency_unavailable');

export async function transaction<T>(
  pool: pg.Pool,
  deadline: number,
  mode: 'write' | 'read' | 'maintenance',
  work: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const remaining = () => Math.ceil(deadline - performance.now());
  if (remaining() <= 0) throw unavailable();
  let client: pg.PoolClient | undefined,
    finished = false,
    reusable = false;
  let timer: ReturnType<typeof setTimeout>;
  let disconnected: () => void;
  const expired = new Promise<never>((_, reject) => {
    disconnected = () => reject(unavailable());
    timer = setTimeout(disconnected, remaining());
  });
  const run = async () => {
    const started = performance.now();
    const c = await pool.connect().catch(() => {
      throw unavailable();
    });
    if (finished) {
      c.release();
      throw unavailable();
    }
    client = c;
    if (mode === 'write') poolAcquired(pool, started);
    c.on('error', disconnected);
    await c.query(
      mode !== 'read'
        ? 'BEGIN ISOLATION LEVEL READ COMMITTED'
        : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    );
    try {
      const ms = remaining();
      if (ms <= 0) throw unavailable();
      await c.query(
        "SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)",
        [String(ms), String(Math.min(ms, 2000))],
      );
      const result = await work(c);
      if (remaining() <= 0) throw unavailable();
      await c.query('COMMIT');
      reusable = true;
      return result;
    } catch (error) {
      if (!finished) {
        await c.query('ROLLBACK');
        reusable = true;
      }
      throw error;
    }
  };
  try {
    return await Promise.race([run(), expired]);
  } catch (error) {
    if (error instanceof pg.DatabaseError && /^(08|53|57|58|55P03|40001)/.test(error.code ?? ''))
      throw unavailable();
    throw error;
  } finally {
    finished = true;
    clearTimeout(timer!);
    if (client) {
      client.off('error', disconnected!);
      // Hourly maintenance has no follow-up request to reuse its idle session.
      client.release(!reusable || mode === 'maintenance');
    }
  }
}
