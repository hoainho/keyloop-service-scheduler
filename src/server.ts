import { pruneKeys, startKeyMaintenance } from './adapters/idempotency-maintenance.js';
import { buildApp } from './app.js';
import {
  createApplicationPool,
  createReadinessPool,
  createReadinessProbe,
} from './adapters/postgres.js';
import { ConfigError, loadConfig } from './config.js';
import { createShutdown } from './lifecycle.js';

const DRAIN_DEADLINE_MS = 5_000;

function emit(record: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env);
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
  const app = buildApp({
    readiness: createReadinessProbe(readinessPool),
    logLevel: config.logLevel,
    booking: {
      pool: applicationPool,
      scope: {
        dealershipId: 'd1000000-0000-0000-0000-000000000001',
        subjectId: 'demo-service-advisor',
      },
      nowNs: () => BigInt(Date.now()) * 1_000_000n,
    },
    availability: {
      // Trusted synthetic dealership context for the T2–T5 demo. T6 supplies authenticated scope.
      dealershipId: 'd1000000-0000-0000-0000-000000000001',
      pool: applicationPool,
      nowNs: () => BigInt(Date.now()) * 1_000_000n,
    },
  });

  const maintainKeys = async () => {
    try {
      const { removed, stale } = await pruneKeys(applicationPool);
      if (stale || removed) emit({ event: 'idempotency_prune', removed, stale });
    } catch {
      emit({ event: 'idempotency_prune_unavailable' });
    }
  };
  const initialMaintenance = maintainKeys();
  const stopMaintenance = startKeyMaintenance(maintainKeys, initialMaintenance);
  const shutdown = createShutdown({
    timeoutMs: DRAIN_DEADLINE_MS,
    steps: [
      { name: 'http', run: () => app.close() },
      { name: 'idempotency_maintenance', run: stopMaintenance },
      { name: 'pools', run: () => Promise.all([applicationPool.end(), readinessPool.end()]) },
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
  emit({ event: 'ready', host: address.address, port: address.port });
}

main().catch((error: unknown) => {
  process.stderr.write(`fatal startup error: ${error instanceof Error ? error.name : 'unknown'}\n`);
  process.exit(1);
});
