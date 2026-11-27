import type pg from 'pg';
import type { SchedulerMetrics } from './metrics.js';

const observers = new WeakMap<pg.Pool, SchedulerMetrics>();
export function observeWritePool(pool: pg.Pool, metrics: SchedulerMetrics) {
  observers.set(pool, metrics);
}
export function poolAcquired(pool: pg.Pool, started: number) {
  observe(() => observers.get(pool)?.poolWait.observe((performance.now() - started) / 1000));
}

/** Observers may lose a sample. A failed observer must never change a transaction or HTTP result. */
export function observe(record: () => void): void {
  try {
    record();
  } catch {
    /* Telemetry must not recursively report its own failure. */
  }
}
