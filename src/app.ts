import type pg from 'pg';
import { createAvailabilityReader } from './adapters/availability-postgres.js';
import { ianaCalendar } from './adapters/calendar/iana-calendar.js';
import { registerAvailabilityRoute } from './adapters/http/availability.js';
import { createAvailability } from './application/availability.js';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerHealthRoutes } from './adapters/http/health.js';
import type { ReadinessProbe } from './application/ports/readiness.js';

export interface BuildAppOptions {
  readonly readiness: ReadinessProbe;
  readonly availability?: {
    readonly pool: pg.Pool;
    readonly dealershipId: string;
    readonly nowNs: () => bigint;
  };
  readonly logLevel?: string;
}

/**
 * Composition root. Returns a fresh instance each call: it never listens and never
 * connects to PostgreSQL; the readiness probe is only consulted when `/readyz` is requested.
 */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const level = options.logLevel;
  const app = Fastify({
    logger:
      level === undefined || level === 'silent'
        ? false
        : { level, serializers: { req: (req) => ({ method: req.method }) } },
  });
  registerHealthRoutes(app, options.readiness);
  if (options.availability) {
    const { pool, dealershipId, nowNs } = options.availability;
    registerAvailabilityRoute(
      app,
      dealershipId,
      createAvailability(createAvailabilityReader(pool, ianaCalendar), ianaCalendar, nowNs),
    );
  }
  return app;
}
