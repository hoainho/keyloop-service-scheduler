import { SchedulerMetrics } from './adapters/observability/metrics.js';
import { management } from './adapters/observability/management.js';
import { observeWritePool } from './adapters/observability/observers.js';
import { closeTracing } from './adapters/observability/spans.js';
import { authenticationFromEnv } from './adapters/http/authentication.js';
import { pruneKeys, startKeyMaintenance } from './adapters/idempotency-maintenance.js';
import { buildApp } from './app.js';
import {
  createApplicationPool,
  createReadinessPool,
  createReadinessProbe,
} from './adapters/postgres.js';
import { ConfigError, loadConfig } from './config.js';
import { createShutdown } from './lifecycle.js';

// Leave half a second for process exit within the external five-second deadline.
const MAX_DRAIN_MS = 4500;

function emit(record: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

async function main(): Promise<void> {
  let config;
  let graceMs;
  try {
    config = loadConfig(process.env);
    graceMs = Number(process.env.SHUTDOWN_GRACE_MS ?? MAX_DRAIN_MS);
    if (!Number.isInteger(graceMs) || graceMs <= 0 || graceMs > MAX_DRAIN_MS)
      throw new ConfigError('SHUTDOWN_GRACE_MS must be an integer between 1 and 4500');
  } catch (error) {
    const message = error instanceof ConfigError ? error.message : 'invalid configuration';
    process.stderr.write(`configuration error: ${message}\n`);
    process.exit(1);
  }

  const onError = (event: { pool: string; code: string | undefined }): void => {
    emit({ event: 'pool_error', pool: event.pool, code: event.code ?? null });
  };
  const applicationPool = createApplicationPool(config.databaseUrl, { onError });
  const readinessPool = createReadinessPool(config.databaseUrl, { onError });
  const readiness = createReadinessProbe(readinessPool);
  const metrics = process.env.METRICS_PORT === undefined ? undefined : new SchedulerMetrics();
  if (metrics) observeWritePool(applicationPool, metrics);
  const manager = metrics && management(metrics, applicationPool, readiness);
  const app = buildApp({
    ...(metrics ? { metrics } : {}),
    authentication: authenticationFromEnv(process.env),
    readiness,
    logLevel: config.logLevel,
    booking: {
      pool: applicationPool,
      nowNs: () => BigInt(Date.now()) * 1_000_000n,
    },
    availability: {
      pool: applicationPool,
      nowNs: () => BigInt(Date.now()) * 1_000_000n,
    },
  });

  const maintainKeys = async () => {
    try {
      const { removed, stale } = await pruneKeys(applicationPool);
      metrics?.pruned.inc(removed);
      if (stale || removed) emit({ event: 'idempotency_prune', removed, stale });
    } catch {
      emit({ event: 'idempotency_prune_unavailable' });
    }
  };
  const initialMaintenance = maintainKeys();
  const stopMaintenance = startKeyMaintenance(maintainKeys, initialMaintenance);
  const shutdown = createShutdown({
    timeoutMs: graceMs,
    steps: [
      {
        name: 'http',
        run: () => {
          // Node closes idle sockets at close() entry. An active reply may finish later.
          // Retire its keep-alive socket promptly after the response has flushed.
          app.server.keepAliveTimeout = 1;
          app.server.keepAliveTimeoutBuffer = 0;
          return app.close();
        },
      },
      ...(manager ? [{ name: 'management', run: () => manager.close() }] : []),
      { name: 'idempotency_maintenance', run: stopMaintenance },
      { name: 'pools', run: () => Promise.all([applicationPool.end(), readinessPool.end()]) },
      { name: 'traces', run: closeTracing },
    ],
  });
  const onSignal = (signal: NodeJS.Signals): void => {
    emit({ event: 'shutdown', signal });
    void shutdown().then((result) => {
      emit({
        event: 'shutdown_complete',
        ok: result.ok,
        failed: result.failed,
        timedOut: result.timedOut,
      });
      process.exit(result.ok ? 0 : 1);
    });
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  await app.listen({ host: config.host, port: config.port });
  // Accept probes during the bounded startup sweep, then advertise the initialized listener.
  await initialMaintenance;
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('unexpected listen address');
  let metricsAddress;
  if (manager) {
    const host =
      process.env.KEYLOOP_COMPOSE_OBSERVABILITY === '1' && process.env.METRICS_HOST === '0.0.0.0'
        ? '0.0.0.0'
        : '127.0.0.1';
    try {
      await manager.listen({ host, port: Number(process.env.METRICS_PORT) });
      metricsAddress = manager.server.address();
    } catch {
      emit({ event: 'management_unavailable' });
    }
  }
  emit({
    event: 'ready',
    host: address.address,
    port: address.port,
    ...(metricsAddress && typeof metricsAddress !== 'string'
      ? { metricsHost: metricsAddress.address, metricsPort: metricsAddress.port }
      : {}),
  });
}

main().catch((error: unknown) => {
  process.stderr.write(`fatal startup error: ${error instanceof Error ? error.name : 'unknown'}\n`);
  process.exit(1);
});
