import type { FastifyInstance } from 'fastify';
import type { ReadinessProbe } from '../../application/ports/readiness.js';

function probeResponse(label: string) {
  return {
    content: {
      'application/json': {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['status'],
          properties: { status: { type: 'string', enum: [label] } },
        },
      },
    },
  };
}

/**
 * `/healthz`: process liveness, always 200 while HTTP is serving; never consults the DB.
 * `/readyz`: 200 only when the readiness probe confirms the database; otherwise 503.
 * Bodies carry no credentials, SQL or driver detail.
 */
export function registerHealthRoutes(app: FastifyInstance, readiness: ReadinessProbe): void {
  app.get(
    '/healthz',
    { schema: { security: [], response: { 200: probeResponse('ok') } } },
    async (_request, reply) => reply.code(200).send({ status: 'ok' }),
  );

  app.get(
    '/readyz',
    {
      schema: {
        security: [],
        response: { 200: probeResponse('ready'), 503: probeResponse('not_ready') },
      },
    },
    async (_request, reply) => {
      let ready: boolean;
      try {
        ready = await readiness.check();
      } catch {
        ready = false;
      }
      return ready
        ? reply.code(200).send({ status: 'ready' })
        : reply.code(503).send({ status: 'not_ready' });
    },
  );
}
