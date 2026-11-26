import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { BookingScope } from '../../application/booking.js';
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

const moveSchema = z.strictObject({
  dealershipId: z.string(),
  startAt: z.string(),
  expectedVersion: z.int().positive().max(2147483647),
});
const listSchema = z.strictObject({ dealershipId: z.string().optional() });
type Params = { id: string };

export function registerLifecycle(
  routes: FastifyInstance,
  trusted: BookingScope,
  lifecycle: ReturnType<typeof createLifecycle>,
) {
  routes.get('/appointments', async (req, reply) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) throw new BookingInputError('invalid_request');
    const dealer = parsed.data.dealershipId;
    const scope = trustedScope(trusted, dealer === undefined ? undefined : canonicalId(dealer));
    return reply
      .header('Cache-Control', 'no-store')
      .send({ appointments: await lifecycle.list(scope.dealershipId) });
  });
  routes.get<{ Params: Params }>('/appointments/:id', async (req, reply) => {
    const result = await lifecycle.get(
      trustedScope(trusted).dealershipId,
      canonicalId(req.params.id),
    );
    return reply.header('Cache-Control', 'no-store').send(result);
  });
  routes.post<{ Params: Params }>('/appointments/:id/cancel', async (req) => {
    if (req.body !== undefined) throw new BookingInputError('invalid_request');
    return lifecycle.cancel(trustedScope(trusted).dealershipId, canonicalId(req.params.id), req.id);
  });
  routes.post<{ Params: Params }>('/appointments/:id/reschedule', async (req, reply) => {
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) throw new BookingInputError('invalid_request');
    const { dealershipId, expectedVersion } = parsed.data;
    const scope = trustedScope(trusted, canonicalId(dealershipId));
    const appointmentId = canonicalId(req.params.id);
    const startAt = utcMinute(parsed.data.startAt);
    const key = requestKey(req);
    validateKey(key);
    const digest = fingerprint([
      'reschedule',
      appointmentId,
      scope.dealershipId,
      startAt,
      expectedVersion,
    ]);
    const receipt = await lifecycle.reschedule(
      { scope, appointmentId, startAt, expectedVersion, key, fingerprint: digest },
      req.id,
    );
    return reply.header('Location', receipt.location).send(receipt.response);
  });
}
