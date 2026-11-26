import { afterEach, expect, it, vi } from 'vitest';
import { startKeyMaintenance } from '../../src/adapters/idempotency-maintenance.js';
afterEach(() => {
  vi.useRealTimers();
});
it('runs on startup and hourly, skips overlapping jobs and drains on close', async () => {
  vi.useFakeTimers();
  let resolve!: () => void;
  const pending = new Promise<void>((r) => {
    resolve = r;
  });
  const run = vi.fn(async () => {}).mockImplementationOnce(() => pending);
  const stop = startKeyMaintenance(run);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3600000);
  expect(run).toHaveBeenCalledTimes(1);
  resolve();
  await vi.advanceTimersByTimeAsync(3600000);
  expect(run).toHaveBeenCalledTimes(2);
  await stop();
  await vi.advanceTimersByTimeAsync(3600000);
  expect(run).toHaveBeenCalledTimes(2);
});
