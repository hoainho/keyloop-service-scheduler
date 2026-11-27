import { traced } from '../observability/spans.js';
import { contract } from './contract.js';
import { requestScope } from './authentication.js';
import type { FastifyInstance } from 'fastify';
import type { createLifecycle } from '../../application/lifecycle.js';
import {
  BookingInputError,
  canonicalId,
  fingerprint,
  requestKey,
  trustedScope,
  utcMinute,
  validateKey,
} from './booking-request.js';

type MoveBody = { dealershipId: string; startAt: string; expectedVersion: number };
type Params = { id: string };

export function registerLifecycle(
  routes: FastifyInstance,
  lifecycle: ReturnType<typeof createLifecycle>,
) {
  routes.get<{ Querystring: { dealershipId?: string } }>(
    '/appointments',
    { schema: contract.list },
    async (req, reply) => {
      const dealer = req.query.dealershipId;
      const scope = trustedScope(
        requestScope(req),
        dealer === undefined ? undefined : canonicalId(dealer),
      );
      return reply
        .header('Cache-Control', 'no-store')
        .send({ appointments: await lifecycle.list(scope.dealershipId) });
    },
  );
  routes.get<{ Params: Params }>(
    '/appointments/:id',
    { schema: contract.read },
    async (req, reply) => {
      const result = await lifecycle.get(
        trustedScope(requestScope(req)).dealershipId,
        canonicalId(req.params.id),
      );
      return reply.header('Cache-Control', 'no-store').send(result);
    },
  );
  routes.post<{ Params: Params }>(
    '/appointments/:id/cancel',
    { schema: contract.cancel },
    async (req) => {
      if (req.body !== undefined) throw new BookingInputError('invalid_request');
      return traced('booking.cancel', () =>
        lifecycle.cancel(
          trustedScope(requestScope(req)).dealershipId,
          canonicalId(req.params.id),
          req.id,
        ),
      );
    },
  );
  routes.post<{ Params: Params; Body: MoveBody }>(
    '/appointments/:id/reschedule',
    { schema: contract.move },
    async (req, reply) => {
      const { dealershipId, expectedVersion } = req.body;
      const scope = trustedScope(requestScope(req), canonicalId(dealershipId));
      const appointmentId = canonicalId(req.params.id);
      const startAt = utcMinute(req.body.startAt);
      const key = requestKey(req);
      validateKey(key);
      const digest = fingerprint([
        'reschedule',
        appointmentId,
        scope.dealershipId,
        startAt,
        expectedVersion,
      ]);
      const receipt = await traced('booking.reschedule', () =>
        lifecycle.reschedule(
          { scope, appointmentId, startAt, expectedVersion, key, fingerprint: digest },
          req.id,
        ),
      );
      return reply.header('Location', receipt.location).send(receipt.response);
    },
  );
}
