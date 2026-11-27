import { observe } from '../observability/observers.js';
import { traced } from '../observability/spans.js';
import type { SchedulerMetrics } from '../observability/metrics.js';
import { contract } from './contract.js';
import { requestScope } from './authentication.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { BookingInput } from '../../application/booking.js';
import { BookingFailure, type BookingCode, type Alternatives } from '../../application/booking.js';
import {
  prepareBooking,
  BookingInputError,
  canonicalId,
  trustedScope,
  requestKey,
} from './booking-request.js';
import type { createBooking } from '../../application/booking.js';

import { registerLifecycle } from './lifecycle.js';
import type { createLifecycle } from '../../application/lifecycle.js';

const problems: Record<
  BookingCode | 'invalid_request' | 'tenant_mismatch' | 'internal_error',
  readonly [number, string]
> = {
  invalid_request: [400, 'Invalid booking request'],
  tenant_mismatch: [403, 'Dealership outside current scope'],
  object_not_found: [404, 'Booking object not found'],
  invalid_owner: [422, 'Vehicle does not belong to the customer'],
  past_start: [422, 'Start time is in the past'],
  outside_hours: [422, 'Service interval is outside opening hours'],
  vehicle_conflict: [409, 'Vehicle already booked'],
  slot_unavailable: [409, 'No qualified pair available'],
  version_conflict: [409, 'Appointment version has changed'],
  invalid_lifecycle: [422, 'Only confirmed appointments can be rescheduled'],
  idempotency_conflict: [409, 'Key already used for a different request'],
  dependency_unavailable: [503, 'Booking temporarily unavailable'],
  internal_error: [500, 'Booking could not be completed'],
};
const details = new Map(Object.entries(problems));
function problem(
  req: FastifyRequest,
  reply: FastifyReply,
  code: keyof typeof problems,
  offers?: Alternatives,
) {
  const [status, title] = details.get(code)!;
  if (status === 503) reply.header('Retry-After', '1');
  return reply
    .code(status)
    .type('application/problem+json')
    .send({
      type: 'urn:keyloop:problem:' + code,
      title,
      status,
      detail: title,
      instance: 'urn:keyloop:request:' + req.id,
      requestId: req.id,
      code,
      alternatives: [],
      ...offers,
    });
}
export function registerBooking(
  app: FastifyInstance,
  book: ReturnType<typeof createBooking>,
  lifecycle: ReturnType<typeof createLifecycle>,
  metrics?: SchedulerMetrics,
) {
  app.register(async (routes) => {
    routes.addHook('preValidation', async (req) => {
      // Authorize the explicit target before validating a key or opening a transaction.
      const body = req.body;
      if (
        body &&
        typeof body === 'object' &&
        'dealershipId' in body &&
        typeof body.dealershipId === 'string'
      ) {
        trustedScope(requestScope(req), canonicalId(body.dealershipId));
      }
    });
    routes.setErrorHandler((error, req, reply) => {
      if (error instanceof BookingInputError) return problem(req, reply, error.code);
      if (error instanceof BookingFailure) return problem(req, reply, error.code, error.offers);
      return problem(
        req,
        reply,
        error instanceof Error &&
          'statusCode' in error &&
          typeof error.statusCode === 'number' &&
          error.statusCode < 500
          ? 'invalid_request'
          : 'internal_error',
      );
    });
    registerLifecycle(routes, lifecycle);
    routes.post<{ Body: BookingInput }>(
      '/appointments',
      { schema: contract.book },
      async (req, reply) => {
        const result = await traced('booking.create', () =>
          book(prepareBooking(req.body, requestScope(req), requestKey(req)), req.id),
        );
        if (!result.replayed) observe(() => metrics?.created.inc());
        return reply.code(201).header('Location', result.location).send(result.response);
      },
    );
  });
}
