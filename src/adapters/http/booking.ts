import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  BookingFailure,
  type BookingCode,
  type BookingScope,
  type Alternatives,
} from '../../application/booking.js';
import { prepareBooking, BookingInputError, requestKey } from './booking-request.js';
import type { createBooking } from '../../application/booking.js';

import { registerLifecycle } from './lifecycle.js';
import type { createLifecycle } from '../../application/lifecycle.js';

const schema = z.strictObject({
  dealershipId: z.string(),
  customerId: z.string(),
  vehicleId: z.string(),
  serviceTypeId: z.string(),
  startAt: z.string(),
});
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
  scope: BookingScope,
  book: ReturnType<typeof createBooking>,
  lifecycle: ReturnType<typeof createLifecycle>,
) {
  app.register(async (routes) => {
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
    registerLifecycle(routes, scope, lifecycle);
    routes.post('/appointments', async (req, reply) => {
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) throw new BookingInputError('invalid_request');
      const result = await book(prepareBooking(parsed.data, scope, requestKey(req)), req.id);
      return reply.code(201).header('Location', result.location).send(result.response);
    });
  });
}
