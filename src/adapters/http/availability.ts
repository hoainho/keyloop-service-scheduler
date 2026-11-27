import { contract } from './contract.js';
import { requestScope } from './authentication.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AvailabilityUnavailable,
  type createAvailability,
} from '../../application/availability.js';
import { InvalidLocalDate } from '../../application/ports/calendar.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidInput(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && uuid.test(value);
}
function localDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const midnight = new Date(value + 'T00:00:00Z');
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === value;
}
const problems = {
  invalid_request: [
    400,
    'Invalid request',
    'Supply a dealership UUID, serviceTypeId UUID and valid local date.',
  ],
  tenant_mismatch: [403, 'Forbidden', 'The requested dealership is outside the current scope.'],
  service_not_found: [404, 'Service not found', 'The service is unavailable in this dealership.'],
  dependency_unavailable: [
    503,
    'Service unavailable',
    'Availability could not be read. Try again shortly.',
  ],
  internal_error: [500, 'Internal server error', 'Availability could not be computed.'],
} as const;
const problemDetails = new Map(Object.entries(problems));
function problem(request: FastifyRequest, reply: FastifyReply, code: keyof typeof problems) {
  const [status, title, detail] = problemDetails.get(code)!;
  if (status === 503) reply.header('Retry-After', '1');
  return reply
    .code(status)
    .type('application/problem+json')
    .send({
      type: 'urn:keyloop:problem:' + code,
      title,
      status,
      detail,
      instance: 'urn:keyloop:request:' + request.id,
      requestId: request.id,
      code,
      alternatives: [],
    });
}

export function registerAvailabilityRoute(
  app: FastifyInstance,
  availability: ReturnType<typeof createAvailability>,
) {
  app.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    '/dealerships/:id/availability',
    { schema: contract.availability, attachValidation: true },
    async (request, reply) => {
      const { dealershipId } = requestScope(request);
      const { id } = request.params;
      const { serviceTypeId, date } = request.query;
      if (uuidInput(id) && id.toLowerCase() !== dealershipId)
        return problem(request, reply, 'tenant_mismatch');
      if (
        request.validationError ||
        !uuidInput(id) ||
        !uuidInput(serviceTypeId) ||
        !localDate(date) ||
        Object.keys(request.query).length !== 2
      )
        return problem(request, reply, 'invalid_request');
      try {
        const result = await availability({
          dealershipId,
          serviceTypeId: serviceTypeId.toLowerCase(),
          date,
        });
        if (!result) return problem(request, reply, 'service_not_found');
        return reply.header('Cache-Control', 'no-store').send(result);
      } catch (error) {
        if (error instanceof InvalidLocalDate) return problem(request, reply, 'invalid_request');
        return problem(
          request,
          reply,
          error instanceof AvailabilityUnavailable ? 'dependency_unavailable' : 'internal_error',
        );
      }
    },
  );
}
