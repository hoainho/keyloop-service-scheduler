// Controls written against surviving mutants of the unit-only StrykerJS run (score 0.5166 at
// 0f84490: config.ts, app.ts, health.ts, lifecycle.ts, postgres.ts). Each test asserts an
// observable outcome, not wiring.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createApplicationPool,
  createReadinessPool,
  createReadinessProbe,
  type ReadinessClient,
} from '../../src/adapters/postgres.js';
import { buildApp } from '../../src/app.js';
import { ConfigError, LOG_LEVELS, loadConfig } from '../../src/config.js';
import { createShutdown } from '../../src/lifecycle.js';
import type { ReadinessProbe } from '../../src/application/ports/readiness.js';

const URL = 'postgres://app:s3cret-value@127.0.0.1:5432/db';
const messageOf = (env: Record<string, string>): string => {
  try {
    loadConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as Error).message;
  }
  return '';
};

describe('configuration messages and boundaries', () => {
  it('T0-MUT ConfigError carries its own name', () => {
    expect(new ConfigError('x').name).toBe('ConfigError');
  });

  it('T0-MUT a missing and an empty DATABASE_URL both report "required", not a parse error', () => {
    expect(messageOf({})).toBe('DATABASE_URL is required');
    expect(messageOf({ DATABASE_URL: '' })).toBe('DATABASE_URL is required');
  });

  it('T0-MUT an unparseable URL and a wrong scheme report distinct exact messages', () => {
    expect(messageOf({ DATABASE_URL: 'not a url' })).toBe(
      'DATABASE_URL must be a valid postgres:// URL',
    );
    expect(messageOf({ DATABASE_URL: 'http://h/db' })).toBe(
      'DATABASE_URL must use the postgres:// or postgresql:// scheme',
    );
    expect(loadConfig({ DATABASE_URL: 'postgres://h/db' }).databaseUrl).toBe('postgres://h/db');
    expect(loadConfig({ DATABASE_URL: 'postgresql://h/db' }).databaseUrl).toBe('postgresql://h/db');
  });

  it('T0-MUT the port boundary is exactly 65535 and rejections use the exact message', () => {
    expect(loadConfig({ DATABASE_URL: URL, PORT: '65535' }).port).toBe(65_535);
    expect(loadConfig({ DATABASE_URL: URL, PORT: '0' }).port).toBe(0);
    for (const PORT of ['65536', '-1', '3000x', '', ' 3000']) {
      expect(messageOf({ DATABASE_URL: URL, PORT })).toBe(
        'PORT must be an integer between 0 and 65535',
      );
    }
  });

  it('T0-MUT the log-level message lists every allowed level and each level is accepted', () => {
    expect(messageOf({ DATABASE_URL: URL, LOG_LEVEL: 'verbose' })).toBe(
      'LOG_LEVEL must be one of: fatal, error, warn, info, debug, trace, silent',
    );
    for (const LOG_LEVEL of LOG_LEVELS) {
      expect(loadConfig({ DATABASE_URL: URL, LOG_LEVEL }).logLevel).toBe(LOG_LEVEL);
    }
  });

  it('T0-MUT an empty HOST is rejected with its own message; an explicit host is kept', () => {
    expect(messageOf({ DATABASE_URL: URL, HOST: '' })).toBe('HOST must not be empty');
    expect(loadConfig({ DATABASE_URL: URL, HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
  });
});

const probe = (
  check: () => Promise<boolean>,
): ReadinessProbe & { check: Mock<() => Promise<boolean>> } => ({
  check: vi.fn(check),
});

describe('/readyz and logger wiring', () => {
  it('T0-MUT /readyz answers 200 ready when the probe says ready, consulting it once', async () => {
    const p = probe(async () => true);
    const app = buildApp({ readiness: p });
    try {
      const res = await app.inject({ method: 'GET', url: '/readyz' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(res.body).toBe('{"status":"ready"}');
      expect(p.check).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('T0-MUT /readyz answers 503 not_ready when the probe says false or throws', async () => {
    for (const check of [
      async () => false,
      async () => {
        throw new Error('driver detail postgres://u:p@h/db');
      },
    ]) {
      const app = buildApp({ readiness: probe(check) });
      try {
        const res = await app.inject({ method: 'GET', url: '/readyz' });
        expect(res.statusCode).toBe(503);
        expect(res.body).toBe('{"status":"not_ready"}');
      } finally {
        await app.close();
      }
    }
  });

  it('T0-MUT no log level or "silent" disables the logger; any other level enables it at that level', async () => {
    const levels = new Map<string | undefined, unknown>();
    for (const logLevel of [undefined, 'silent', 'warn', 'debug', 'info']) {
      const app = buildApp({
        readiness: probe(async () => true),
        ...(logLevel ? { logLevel } : {}),
      });
      levels.set(logLevel, app.log.level);
      await app.close();
    }
    expect(levels.get(undefined)).toBeUndefined();
    expect(levels.get('silent')).toBeUndefined();
    expect(levels.get('warn')).toBe('warn');
    expect(levels.get('debug')).toBe('debug');
    expect(levels.get('info')).toBe('info');
  });
});

describe('shutdown naming at the deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('T0-MUT a hung step without a name reports no failed name rather than inventing one', async () => {
    const shutdown = createShutdown({
      timeoutMs: 1_000,
      steps: [{ name: '', run: () => new Promise<void>(() => undefined) }],
    });
    const pending = shutdown();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toEqual({ ok: false, failed: [], timedOut: true });
  });
});

describe('pool factories', () => {
  const pools: Array<{ end(): Promise<void> }> = [];
  afterEach(async () => {
    for (const p of pools.splice(0)) await p.end();
  });

  it('T0-MUT the application pool is lazy, max 10, with a default and an overridable name', () => {
    const a = createApplicationPool(URL);
    const b = createApplicationPool(URL, { applicationName: 'custom-app' });
    pools.push(a, b);
    expect(a.options.max).toBe(10);
    expect(a.options.application_name).toBe('keyloop-app');
    expect(b.options.application_name).toBe('custom-app');
    expect(a.totalCount).toBe(0);
  });

  it('T0-MUT the readiness pool is max 1 with 500 ms driver and server limits', () => {
    const a = createReadinessPool(URL);
    const b = createReadinessPool(URL, { applicationName: 'custom-ready' });
    pools.push(a, b);
    expect(a.options.max).toBe(1);
    expect(a.options.application_name).toBe('keyloop-readiness');
    expect(b.options.application_name).toBe('custom-ready');
    expect(a.options.connectionTimeoutMillis).toBe(500);
    expect(a.options.query_timeout).toBe(500);
    expect(a.options.statement_timeout).toBe(500);
  });

  it('T0-MUT idle-client errors are sanitized to {pool, code} per pool and never throw', () => {
    const seen: Array<{ pool: string; code: string | undefined }> = [];
    const app = createApplicationPool(URL, { onError: (e) => seen.push(e) });
    const ready = createReadinessPool(URL, { onError: (e) => seen.push(e) });
    pools.push(app, ready);
    app.emit('error', Object.assign(new Error('secret detail'), { code: 'ECONNRESET' }));
    ready.emit('error', new Error('no code'));
    expect(seen).toEqual([
      { pool: 'application', code: 'ECONNRESET' },
      { pool: 'readiness', code: undefined },
    ]);
    const quiet = createApplicationPool(URL);
    pools.push(quiet);
    expect(() => quiet.emit('error', new Error('x'))).not.toThrow();
  });
});

describe('readiness probe failure paths that settle without waiting for the deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('T0-MUT a synchronous pool.connect throw settles false immediately and clears its timer', async () => {
    const check = createReadinessProbe({
      connect: () => {
        throw new Error('pool exploded');
      },
    }).check();
    expect(await check).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('T0-MUT a rejected acquisition settles false immediately, not at the deadline', async () => {
    let settled: boolean | undefined;
    void createReadinessProbe({
      connect: () => Promise.reject(new Error('refused')),
    })
      .check()
      .then((r) => {
        settled = r;
      });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('T0-MUT a probe that failed does not leak into the next one (a fresh probe starts)', async () => {
    const client: ReadinessClient = { query: async () => 1, release: vi.fn() };
    let calls = 0;
    const probeUnderTest = createReadinessProbe({
      connect: async () => {
        calls += 1;
        if (calls === 1) throw new Error('first fails');
        return client;
      },
    });
    expect(await probeUnderTest.check()).toBe(false);
    expect(await probeUnderTest.check()).toBe(true);
    expect(calls).toBe(2);
  });
});
