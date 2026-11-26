import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createReadinessProbe,
  type ReadinessClient,
  type ReadinessPool,
} from '../../src/adapters/postgres.js';

interface FakeClient extends ReadinessClient {
  query: Mock<(sql: string) => Promise<unknown>>;
  release: Mock<(destroy?: boolean | Error) => void>;
}

function client(query: () => Promise<unknown>): FakeClient {
  return {
    query: vi.fn((sql: string) => {
      void sql;
      return query();
    }),
    release: vi.fn(),
  };
}

const never = (): Promise<never> => new Promise<never>(() => undefined);
const later = <T>(ms: number, value: () => T): Promise<T> =>
  new Promise<T>((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(value());
      } catch (error) {
        reject(error);
      }
    }, ms),
  );

const rejections: unknown[] = [];
const onRejection = (reason: unknown): void => {
  rejections.push(reason);
};

beforeEach(() => {
  rejections.length = 0;
  process.on('unhandledRejection', onRejection);
  // setImmediate stays real so `settle()` can flush pending unhandled-rejection checks.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
});
afterEach(() => {
  vi.useRealTimers();
  process.off('unhandledRejection', onRejection);
});

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('readiness probe deadline and cleanup', () => {
  it('T0-06 enforces an exact 500 ms deadline when acquisition never completes', async () => {
    const pool: ReadinessPool = { connect: vi.fn(never) };
    const probe = createReadinessProbe(pool);
    let result: boolean | undefined;
    void probe.check().then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('T0-06 acquisition and query share one 500 ms budget and the client is destroyed', async () => {
    const c = client(never);
    const pool: ReadinessPool = { connect: vi.fn(() => later(300, () => c)) };
    const probe = createReadinessProbe(pool);
    let result: boolean | undefined;
    void probe.check().then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(result).toBeUndefined();
    expect(c.query).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(c.release).toHaveBeenCalledTimes(1);
    expect(c.release).toHaveBeenCalledWith(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(c.release).toHaveBeenCalledTimes(1);
  });

  it('T0-06 a late acquisition after the deadline is destroyed exactly once and never queried', async () => {
    const c = client(async () => 1);
    const pool: ReadinessPool = { connect: vi.fn(() => later(900, () => c)) };
    const probe = createReadinessProbe(pool);
    let result: boolean | undefined;
    void probe.check().then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(result).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(c.query).not.toHaveBeenCalled();
    expect(c.release).toHaveBeenCalledTimes(1);
    expect(c.release).toHaveBeenCalledWith(true);
  });

  it('T0-06 a late rejected acquisition produces no unhandled rejection', async () => {
    const pool: ReadinessPool = {
      connect: vi.fn(() =>
        later(800, (): ReadinessClient => {
          throw new Error('late failure');
        }),
      ),
    };
    const probe = createReadinessProbe(pool);
    void probe.check();
    await vi.advanceTimersByTimeAsync(2_000);
    await settle();
    expect(rejections).toEqual([]);
  });

  it('T0-06 a healthy probe releases the client back to the pool without destroying it', async () => {
    const c = client(async () => ({ rows: [{ '?column?': 1 }] }));
    const pool: ReadinessPool = { connect: vi.fn(async () => c) };
    const probe = createReadinessProbe(pool);
    const pending = probe.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(await pending).toBe(true);
    expect(c.query).toHaveBeenCalledWith('SELECT 1');
    expect(c.release).toHaveBeenCalledTimes(1);
    expect(c.release.mock.calls[0]?.[0]).toBeFalsy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('T0-06 a failed query is not ready and destroys the client', async () => {
    const c = client(async () => {
      throw new Error('boom');
    });
    const pool: ReadinessPool = { connect: vi.fn(async () => c) };
    const pending = createReadinessProbe(pool).check();
    await vi.advanceTimersByTimeAsync(0);
    expect(await pending).toBe(false);
    expect(c.release).toHaveBeenCalledTimes(1);
    expect(c.release.mock.calls[0]?.[0]).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('T0-06 repeated timeouts never exhaust the pool: every acquired client is destroyed once', async () => {
    const acquired: FakeClient[] = [];
    const pool: ReadinessPool = {
      connect: vi.fn(async () => {
        const c = client(never);
        acquired.push(c);
        return c;
      }),
    };
    const probe = createReadinessProbe(pool);
    for (let i = 0; i < 20; i += 1) {
      const pending = probe.check();
      await vi.advanceTimersByTimeAsync(500);
      expect(await pending).toBe(false);
    }
    expect(acquired).toHaveLength(20);
    for (const c of acquired) expect(c.release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('readiness single-flight', () => {
  it('T0-06 concurrent probes share one query; a completed result is not cached', async () => {
    const c = client(async () => 1);
    const connect = vi.fn(async () => {
      await later(50, () => undefined);
      return c;
    });
    const probe = createReadinessProbe({ connect });
    const first = Promise.all([probe.check(), probe.check(), probe.check()]);
    await vi.advanceTimersByTimeAsync(50);
    expect(await first).toEqual([true, true, true]);
    expect(connect).toHaveBeenCalledTimes(1);
    const second = probe.check();
    await vi.advanceTimersByTimeAsync(50);
    expect(await second).toBe(true);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('T0-06 a failing first caller settles every waiter and the next request recovers', async () => {
    let healthy = false;
    const c = client(async () => {
      if (!healthy) throw new Error('db down');
      return 1;
    });
    const connect = vi.fn(async () => c);
    const probe = createReadinessProbe({ connect });
    const waiters = Promise.all([probe.check(), probe.check(), probe.check()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await waiters).toEqual([false, false, false]);
    expect(connect).toHaveBeenCalledTimes(1);
    healthy = true;
    const recovered = probe.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(await recovered).toBe(true);
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
