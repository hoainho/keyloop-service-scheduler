import Fastify from 'fastify';
import type pg from 'pg';
import type { ReadinessProbe } from '../../application/ports/readiness.js';
import type { SchedulerMetrics } from './metrics.js';

export function management(metrics: SchedulerMetrics, pool: pg.Pool, probe: ReadinessProbe) {
  const app = Fastify({ logger: false });
  let collecting: Promise<string> | undefined;
  app.get('/metrics', async (_request, reply) => {
    try {
      collecting ??= metrics.scrape(pool, probe).finally(() => {
        collecting = undefined;
      });
      return reply.type(metrics.registry.contentType).send(await collecting);
    } catch {
      return reply.code(503).send('Metrics unavailable');
    }
  });
  return app;
}
