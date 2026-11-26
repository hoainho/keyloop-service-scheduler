import Fastify, { type FastifyInstance } from 'fastify';
import { registerHealthRoutes } from './adapters/http/health.js';
import type { ReadinessProbe } from './application/ports/readiness.js';

export interface BuildAppOptions {
  readonly readiness: ReadinessProbe;
  readonly logLevel?: string;
}

/**
 * Composition root. Returns a fresh instance each call: it never listens and never
 * connects to PostgreSQL; the readiness probe is only consulted when `/readyz` is requested.
 */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const level = options.logLevel;
  const app = Fastify({
    logger: level === undefined || level === 'silent' ? false : { level },
  });
  registerHealthRoutes(app, options.readiness);
  return app;
}
