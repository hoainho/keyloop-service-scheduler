import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SETUP_TOTAL_MS,
  boundedSetup,
  budgetFromEnv,
  commandTimeout,
  createSetupBudget,
  sanitizeLog,
} from '../../scripts/lib/setup-budget.mjs';

function fakeClock(): { now: () => number; advance: (ms: number) => void } {
  let t = 1_000_000;
  return {
    now: () => t,
    advance: (ms) => {
      t += ms;
    },
  };
}

describe('one 60-second startup-and-readiness setup budget', () => {
  it('T0-SETUP budget is 60 s in total and only ever shrinks', () => {
    const clock = fakeClock();
    const budget = createSetupBudget(undefined, clock.now);
    expect(SETUP_TOTAL_MS).toBe(60_000);
    expect(budget.remaining()).toBe(60_000);
    clock.advance(25_000);
    expect(budget.elapsed()).toBe(25_000);
    expect(budget.remaining()).toBe(35_000);
    clock.advance(100_000);
    expect(budget.remaining()).toBe(0);
  });

  it('T0-SETUP the environment can lower the budget but never raise it above 60 s', () => {
    expect(budgetFromEnv({})).toBe(60_000);
    expect(budgetFromEnv({ KEYLOOP_SETUP_BUDGET_MS: '700' })).toBe(700);
    expect(budgetFromEnv({ KEYLOOP_SETUP_BUDGET_MS: '600000' })).toBe(60_000);
    expect(budgetFromEnv({ KEYLOOP_SETUP_BUDGET_MS: 'abc' })).toBe(60_000);
    expect(budgetFromEnv({ KEYLOOP_SETUP_BUDGET_MS: '-5' })).toBe(60_000);
  });

  it('T0-SETUP startup that consumes budget leaves only the remainder for SQL and commands', async () => {
    const clock = fakeClock();
    const budget = createSetupBudget(60_000, clock.now);
    const seen: { startRemaining?: number; sqlTotal?: number; commandCap?: number } = {};
    await boundedSetup({
      budget,
      start: async (b) => {
        seen.startRemaining = b.remaining();
        clock.advance(25_000);
        return 'handle';
      },
      waitReady: async (_handle, { totalMs }) => {
        seen.sqlTotal = totalMs;
        seen.commandCap = commandTimeout(budget);
      },
    });
    expect(seen).toEqual({ startRemaining: 60_000, sqlTotal: 35_000, commandCap: 35_000 });
  });

  it('T0-SETUP command timeouts honour their own cap but never exceed the remainder or reach zero', () => {
    const clock = fakeClock();
    const budget = createSetupBudget(60_000, clock.now);
    expect(commandTimeout(budget, 10_000)).toBe(10_000);
    expect(commandTimeout(budget)).toBe(60_000);
    clock.advance(59_999);
    expect(commandTimeout(budget, 10_000)).toBe(1);
    clock.advance(10);
    expect(commandTimeout(budget)).toBe(1);
  });

  it('T0-SETUP a startup that uses the whole budget never reaches SQL, logs sanitized and cleans up', async () => {
    const clock = fakeClock();
    const budget = createSetupBudget(60_000, clock.now);
    const waitReady = vi.fn();
    const cleanup = vi.fn(async () => undefined);
    const logs: string[] = [];
    await expect(
      boundedSetup({
        budget,
        start: async () => {
          clock.advance(60_000);
          return { id: 'c1' };
        },
        waitReady,
        diagnostics: async () =>
          'ready on postgres://app:hunter2@127.0.0.1:5432/db\nPOSTGRES_PASSWORD=hunter2',
        cleanup,
        log: (m) => logs.push(m),
        secrets: ['hunter2'],
      }),
    ).rejects.toThrow(/setup budget exhausted before SQL readiness/);
    expect(waitReady).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledWith({ id: 'c1' });
    const text = logs.join('\n');
    expect(text).toContain('startup diagnostics');
    expect(text).not.toContain('hunter2');
  });

  it('T0-SETUP a failing readiness wait logs safely, cleans up and keeps the cause', async () => {
    const budget = createSetupBudget(60_000, fakeClock().now);
    const cleanup = vi.fn(async () => undefined);
    const logs: string[] = [];
    await expect(
      boundedSetup({
        budget,
        start: async () => 'h',
        waitReady: async () => {
          throw new Error('not SQL-ready after 3 attempts');
        },
        diagnostics: async () =>
          'FATAL: password authentication failed for user "keyloop" token=abc123',
        cleanup,
        log: (m) => logs.push(m),
      }),
    ).rejects.toThrow(/not SQL-ready after 3 attempts/);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(logs.join('\n')).not.toContain('abc123');
  });

  it('T0-SETUP a diagnostics or cleanup failure never masks the setup error', async () => {
    const budget = createSetupBudget(60_000, fakeClock().now);
    await expect(
      boundedSetup({
        budget,
        start: async () => 'h',
        waitReady: async () => {
          throw new Error('original cause');
        },
        diagnostics: async () => {
          throw new Error('logs unavailable');
        },
        cleanup: async () => {
          throw new Error('rm failed');
        },
        log: () => undefined,
      }),
    ).rejects.toThrow(/original cause/);
  });
});

describe('setup deadline on a startup that never settles', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('T0-SETUP rejects at the budget and cleans a handle that arrives late', async () => {
    const budget = createSetupBudget(60_000);
    let finish: (h: string) => void = () => undefined;
    const cleanup = vi.fn(async () => undefined);
    const pending = boundedSetup({
      budget,
      start: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
      waitReady: async () => undefined,
      cleanup,
      log: () => undefined,
    });
    const settled = pending.then(
      () => 'resolved',
      (e: Error) => e.message,
    );
    await vi.advanceTimersByTimeAsync(59_999);
    expect(cleanup).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled).toMatch(/setup budget exhausted during startup/);
    finish('late-handle');
    await vi.advanceTimersByTimeAsync(0);
    expect(cleanup).toHaveBeenCalledWith('late-handle');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('startup log sanitizing', () => {
  it('T0-SETUP redacts credentials and secrets, keeps the tail and caps the size', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
    lines.push(
      'url postgres://u:pw123@h:5432/db and Authorization: Bearer abc.def and secret-literal',
    );
    const out = sanitizeLog(lines.join('\n'), ['secret-literal']);
    expect(out).not.toContain('pw123');
    expect(out).not.toContain('abc.def');
    expect(out).not.toContain('secret-literal');
    expect(out).toContain('postgres://u:***@h:5432/db');
    expect(out).not.toContain('line 0\n');
    expect(out.split('\n').length).toBeLessThanOrEqual(40);
    expect(sanitizeLog('x'.repeat(100_000)).length).toBeLessThanOrEqual(4_000);
  });
});
