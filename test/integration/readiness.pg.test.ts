import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createApplicationPool,
  createReadinessPool,
  createReadinessProbe,
} from '../../src/adapters/postgres.js';
import { buildApp } from '../../src/app.js';
import {
  OwnedPostgres,
  startDatabaseWithProxy,
  urlFor,
  waitForSql,
} from '../helpers/pg-fixture.js';
import { TcpProxy } from '../helpers/tcp-proxy.js';

const READINESS_APP = 'keyloop-readiness-test';
const APPLICATION_APP = 'keyloop-app-test';

let db: OwnedPostgres;
let proxy: TcpProxy;
let appUrl: string;
let readinessPool: pg.Pool;
let applicationPool: pg.Pool;
let app: FastifyInstance;
const rejections: unknown[] = [];
const onRejection = (reason: unknown): void => {
  rejections.push(reason);
};

async function retarget(): Promise<void> {
  proxy.setUpstream('127.0.0.1', await db.hostPort());
  proxy.severAll();
}

async function get(path: string): Promise<{ status: number; body: string; ms: number }> {
  const started = performance.now();
  // Harness guard only: a probe that never settles shows up as status -1, not a test hang.
  const res = await Promise.race([
    app.inject({ method: 'GET', url: path }),
    new Promise<{ statusCode: number; body: string }>((resolve) =>
      setTimeout(() => resolve({ statusCode: -1, body: 'harness: no response in 3000 ms' }), 3_000),
    ),
  ]);
  return { status: res.statusCode, body: res.body, ms: performance.now() - started };
}

async function eventually<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms: number): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await fn();
  while (!ok(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await fn();
  }
  return value;
}

beforeAll(async () => {
  process.on('unhandledRejection', onRejection);
  const started = await startDatabaseWithProxy();
  db = started.db;
  proxy = started.proxy;
  appUrl = started.appUrl;
  process.stderr.write(
    `setup: SQL ready through stable endpoint after ${started.ready.attempts} attempt(s), ${started.ready.elapsedMs} ms: ${JSON.stringify(started.ready.result)} image=${db.image} mode=${db.mode}\n`,
  );
  readinessPool = createReadinessPool(urlFor('127.0.0.1', proxy.port, READINESS_APP), {
    applicationName: READINESS_APP,
  });
  applicationPool = createApplicationPool(urlFor('127.0.0.1', proxy.port, APPLICATION_APP), {
    applicationName: APPLICATION_APP,
  });
  app = buildApp({ readiness: createReadinessProbe(readinessPool) });
  await app.ready();
});

afterEach(() => {
  proxy.unstall();
});

afterAll(async () => {
  process.off('unhandledRejection', onRejection);
  const bounded = (p: Promise<unknown> | undefined): Promise<unknown> =>
    Promise.race([p ?? Promise.resolve(), new Promise((resolve) => setTimeout(resolve, 5_000))]);
  await bounded(app?.close());
  await bounded(readinessPool?.end().catch(() => undefined));
  await bounded(applicationPool?.end().catch(() => undefined));
  await proxy?.close();
  await db?.dispose();
});

describe('readiness against real PostgreSQL', () => {
  it('T0-04 reports ready after an actual SELECT 1 on a database without migrations', async () => {
    expect(await db.sessionCount(READINESS_APP)).toBe(0);
    const res = await get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toBe('{"status":"ready"}');
    expect(await db.sessionCount(READINESS_APP)).toBe(1);
    const admin = await db.connectDirect();
    try {
      const tables = await admin.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema = 'public'",
      );
      expect(tables.rows[0]?.n).toBe('0');
    } finally {
      await admin.end();
    }
  });

  it('T0-05 outage gives 503 not_ready with health 200; the same endpoint recovers within 10 s', async () => {
    expect((await get('/readyz')).status).toBe(200);
    await db.stop();
    const down = await get('/readyz');
    expect(down.status).toBe(503);
    expect(down.body).toBe('{"status":"not_ready"}');
    expect(down.body).not.toMatch(/keyloop|password|SELECT|ECONN|postgres/i);
    const health = await get('/healthz');
    expect(health.status).toBe(200);
    expect(health.body).toBe('{"status":"ok"}');

    await db.start();
    await retarget();
    await waitForSql(appUrl);
    const sqlReadyAt = Date.now();
    const recovered = await eventually(
      () => get('/readyz'),
      (r) => r.status === 200,
      10_000,
    );
    expect(recovered.status).toBe(200);
    expect(Date.now() - sqlReadyAt).toBeLessThanOrEqual(10_000);
    expect(recovered.body).toBe('{"status":"ready"}');
  });

  it('T0-05 forced upstream-port rotation: the raw old port cannot recover, the stable proxy does', async () => {
    expect((await get('/readyz')).status).toBe(200);
    const { oldPort, newPort } = await db.republishOnDifferentPort();
    expect(newPort).not.toBe(oldPort);
    await expect(waitForSql(urlFor('127.0.0.1', oldPort), { totalMs: 2_000 })).rejects.toThrow(
      /not SQL-ready/,
    );
    expect((await get('/readyz')).status).toBe(503);

    await retarget();
    await waitForSql(appUrl);
    const sqlReadyAt = Date.now();
    const recovered = await eventually(
      () => get('/readyz'),
      (r) => r.status === 200,
      10_000,
    );
    expect(recovered.status).toBe(200);
    expect(Date.now() - sqlReadyAt).toBeLessThanOrEqual(10_000);
  });

  it('T0-06 stalled DB fails readiness within 1,500 ms without leaking waiters, sockets or sessions', async () => {
    expect((await get('/readyz')).status).toBe(200);
    const baseline = {
      total: readinessPool.totalCount,
      idle: readinessPool.idleCount,
      sessions: await db.sessionCount(READINESS_APP),
      sockets: proxy.activeSockets,
    };
    expect(baseline).toEqual({ total: 1, idle: 1, sessions: 1, sockets: 1 });

    // query-stall: an idle established connection exists, then the path stalls.
    // connect-stall: no connection exists (all severed), so acquisition itself stalls.
    let unstalledAt = performance.now();
    proxy.unstall();
    for (const variant of ['query-stall', 'connect-stall'] as const) {
      for (let i = 0; i < 3; i += 1) {
        if (variant === 'query-stall') {
          // A new connection after a timed-out query shares its probe's 500 ms deadline.
          const deadline = unstalledAt + 10_000;
          const recovered = await eventually(
            () => get('/readyz'),
            (res) => {
              expect(performance.now()).toBeLessThanOrEqual(deadline);
              if (res.status === 200) return true;
              expect(res.status).toBe(503);
              expect(res.body).toBe('{"status":"not_ready"}');
              return false;
            },
            deadline - performance.now(),
          );
          expect(recovered.status).toBe(200);
          expect(recovered.body).toBe('{"status":"ready"}');
          expect(readinessPool.idleCount).toBe(1);
        } else {
          proxy.severAll();
          await eventually(
            async () => readinessPool.totalCount,
            (n) => n === 0,
            2_000,
          );
          expect(readinessPool.totalCount).toBe(0);
        }
        proxy.stall();
        const res = await get('/readyz');
        expect(res.status, `${variant} #${i}`).toBe(503);
        expect(res.ms, `${variant} #${i}`).toBeLessThanOrEqual(1_500);
        expect(readinessPool.waitingCount).toBe(0);
        unstalledAt = performance.now();
        proxy.unstall();
      }
    }

    const settled = await eventually(
      async () => ({
        waiting: readinessPool.waitingCount,
        sockets: proxy.activeSockets,
        sessions: await db.sessionCount(READINESS_APP),
      }),
      (s) => s.sockets <= 1 && s.sessions <= 1 && s.waiting === 0,
      5_000,
    );
    expect(settled.waiting).toBe(0);
    expect(settled.sockets).toBeLessThanOrEqual(1);
    expect(settled.sessions).toBeLessThanOrEqual(1);

    const recovered = await get('/readyz');
    expect(recovered.status).toBe(200);
    const after = {
      total: readinessPool.totalCount,
      idle: readinessPool.idleCount,
      waiting: readinessPool.waitingCount,
      sessions: await eventually(
        () => db.sessionCount(READINESS_APP),
        (n) => n === 1,
        5_000,
      ),
      sockets: await eventually(
        async () => proxy.activeSockets,
        (n) => n === 1,
        5_000,
      ),
    };
    expect(after).toEqual({ total: 1, idle: 1, waiting: 0, sessions: 1, sockets: 1 });
    await new Promise((resolve) => setImmediate(resolve));
    expect(rejections).toEqual([]);
  });

  it('T0-06 holding all 10 application clients cannot fail readiness of a healthy database', async () => {
    const held: pg.PoolClient[] = [];
    try {
      for (let i = 0; i < 10; i += 1) held.push(await applicationPool.connect());
      expect(applicationPool.totalCount).toBe(10);
      expect(applicationPool.idleCount).toBe(0);
      const waiter = applicationPool.connect();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(applicationPool.waitingCount).toBe(1);
      expect(await db.sessionCount(APPLICATION_APP)).toBe(10);

      const res = await get('/readyz');
      expect(res.status).toBe(200);
      expect(res.ms).toBeLessThan(500);

      // Sensitivity control: a probe wrongly sharing the saturated application pool fails.
      const shared = createReadinessProbe(applicationPool);
      const startedShared = performance.now();
      expect(await shared.check()).toBe(false);
      expect(performance.now() - startedShared).toBeLessThanOrEqual(1_500);

      held.pop()?.release();
      const extra = await waiter;
      held.push(extra);
    } finally {
      for (const c of held) c.release();
    }
    expect(applicationPool.waitingCount).toBe(0);
  });
});
