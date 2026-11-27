import { observe } from './observers.js';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { SchedulerMetrics } from './metrics.js';

export function requestId(request: IncomingMessage) {
  const id = request.headers['x-request-id'];
  return typeof id === 'string' &&
    id.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ? id.toLowerCase()
    : randomUUID();
}
export function observeRequest(
  req: FastifyRequest,
  reply: FastifyReply,
  metrics?: SchedulerMetrics,
) {
  const started = performance.now();
  reply.header('x-request-id', req.id);
  // The router can reject malformed URLs before Fastify invokes onResponse.
  reply.raw.once('finish', () =>
    observe(() => {
      const route = req.routeOptions.url ?? 'unmatched';
      const statusCode = reply.raw.statusCode;
      req.log.info({ route, statusCode }, 'request completed');
      if (route === '/appointments' && req.method === 'POST') {
        metrics?.bookingRequests.inc();
        if (statusCode === 409) metrics?.conflicts.inc();
      }
      metrics?.completed(
        route,
        statusCode,
        (performance.now() - started) / 1000,
        Boolean(req.tenant),
      );
    }),
  );
}
