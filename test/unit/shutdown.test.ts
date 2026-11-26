import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../../src/lifecycle.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('bounded shutdown', () => {
  it('T0-07 runs steps in order and reports ok', async () => {
    const order: string[] = [];
    const shutdown = createShutdown({
      timeoutMs: 5_000,
      steps: [
        { name: 'http', run: async () => void order.push('http') },
        { name: 'pools', run: async () => void order.push('pools') },
      ],
    });
    expect(await shutdown()).toEqual({ ok: true, failed: [], timedOut: false });
    expect(order).toEqual(['http', 'pools']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('T0-07 a step that never settles fails visibly at exactly 5 s instead of hanging', async () => {
    const shutdown = createShutdown({
      timeoutMs: 5_000,
      steps: [
        { name: 'http', run: () => new Promise<void>(() => undefined) },
        { name: 'pools', run: async () => undefined },
      ],
    });
    let result: Awaited<ReturnType<typeof shutdown>> | undefined;
    void shutdown().then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ ok: false, failed: ['http'], timedOut: true });
  });

  it('T0-07 a failing step does not skip later steps and repeated calls share one run', async () => {
    const pools = vi.fn(async () => undefined);
    const shutdown = createShutdown({
      timeoutMs: 5_000,
      steps: [
        {
          name: 'http',
          run: async () => {
            throw new Error('close failed');
          },
        },
        { name: 'pools', run: pools },
      ],
    });
    const [a, b] = await Promise.all([shutdown(), shutdown()]);
    expect(a).toBe(b);
    expect(a).toEqual({ ok: false, failed: ['http'], timedOut: false });
    expect(pools).toHaveBeenCalledTimes(1);
  });
});
