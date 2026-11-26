import pg from 'pg';
import type { ReadinessProbe } from '../application/ports/readiness.js';

export interface PoolOptions {
  readonly applicationName?: string;
  readonly onError?: (event: { pool: string; code: string | undefined }) => void;
}

const DEFAULT_DEADLINE_MS = 500;

function attach(pool: pg.Pool, name: string, options: PoolOptions): pg.Pool {
  // Idle-client errors must never crash the process or leak connection details.
  pool.on('error', (error: Error & { code?: string }) => {
    options.onError?.({ pool: name, code: error.code });
  });
  return pool;
}

/** Lazy application pool (max 10): no connection is opened until a client is requested. */
export function createApplicationPool(databaseUrl: string, options: PoolOptions = {}): pg.Pool {
  return attach(
    new pg.Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: 1000,
      application_name: options.applicationName ?? 'keyloop-app',
    }),
    'application',
    options,
  );
}

/**
 * Dedicated readiness pool (max 1), separate from the application pool so saturating the
 * application can never fail readiness. Driver and server timeouts are defense in depth
 * behind the probe's own deadline.
 */
export function createReadinessPool(databaseUrl: string, options: PoolOptions = {}): pg.Pool {
  return attach(
    new pg.Pool({
      connectionString: databaseUrl,
      max: 1,
      application_name: options.applicationName ?? 'keyloop-readiness',
      connectionTimeoutMillis: DEFAULT_DEADLINE_MS,
      query_timeout: DEFAULT_DEADLINE_MS,
      statement_timeout: DEFAULT_DEADLINE_MS,
    }),
    'readiness',
    options,
  );
}

export interface ReadinessClient {
  query(sql: string): Promise<unknown>;
  release(destroy?: boolean | Error): void;
}

/** The slice of pg.Pool the readiness probe needs; keeps the probe testable with fakes. */
export interface ReadinessPool {
  connect(): Promise<ReadinessClient>;
}

export interface ReadinessOptions {
  readonly deadlineMs?: number;
}

/**
 * Readiness probe with one end-to-end deadline (default 500 ms) measured from probe entry;
 * acquisition and `SELECT 1` share it. On expiry the probe settles `false`, destroys a
 * checked-out client (never returns a possibly wedged connection to the pool) and, if the
 * acquisition completes late, destroys that client exactly once without querying it.
 * Only simultaneous in-flight probes are coalesced; a finished result is never cached.
 */
export function createReadinessProbe(
  pool: ReadinessPool,
  options: ReadinessOptions = {},
): ReadinessProbe {
  const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
  let inFlight: Promise<boolean> | undefined;

  const probeOnce = (): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      let settled = false;
      let client: ReadinessClient | undefined;
      let released = false;

      const release = (destroy: boolean): void => {
        if (client === undefined || released) return;
        released = true;
        try {
          if (destroy) client.release(true);
          else client.release();
        } catch {
          // releasing must never throw out of the probe
        }
      };
      const finish = (ready: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        release(!ready);
        resolve(ready);
      };
      const timer = setTimeout(() => finish(false), deadlineMs);

      let acquisition: Promise<ReadinessClient>;
      try {
        acquisition = pool.connect();
      } catch {
        finish(false);
        return;
      }
      acquisition.then(
        (acquired) => {
          if (settled) {
            // Late acquisition after the deadline: nobody owns this client any more.
            try {
              acquired.release(true);
            } catch {
              // ignore
            }
            return;
          }
          client = acquired;
          acquired.query('SELECT 1').then(
            () => finish(true),
            () => finish(false),
          );
        },
        () => finish(false),
      );
    });

  return {
    check(): Promise<boolean> {
      inFlight ??= probeOnce().finally(() => {
        inFlight = undefined;
      });
      return inFlight;
    },
  };
}
