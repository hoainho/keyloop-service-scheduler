import type { FastifySchema } from 'fastify';

const text = { type: 'string' };
const uuid = { type: 'string', format: 'uuid' };
const instant = { type: 'string', format: 'date-time' };
const integer = { type: 'integer', minimum: 1 };
function object(properties: Record<string, object>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}
const array = (items: object) => ({ type: 'array', items });
const interval = object({ startAt: instant, endAt: instant });
const receipt = object({ appointmentId: uuid });
const appointment = object({
  appointmentId: uuid,
  dealershipId: uuid,
  customerId: uuid,
  vehicleId: uuid,
  serviceTypeId: uuid,
  technicianId: uuid,
  bayId: uuid,
  durationMinutes: integer,
  startAt: instant,
  endAt: instant,
  version: integer,
  status: { type: 'string', enum: ['confirmed', 'cancelled'] },
  cancelledAt: { ...instant, nullable: true },
});
const problemFields = {
  type: text,
  title: text,
  detail: text,
  status: { type: 'integer' },
  instance: text,
  requestId: uuid,
  code: text,
  alternatives: array(interval),
};
const problem = object(
  { ...problemFields, asOf: instant, searchThrough: text },
  Object.keys(problemFields),
);
const params = object({ id: uuid });
const key = {
  type: 'object',
  required: ['idempotency-key'],
  properties: { 'idempotency-key': { type: 'string', minLength: 1, maxLength: 128 } },
};
const descriptions = new Map([
  [400, 'Invalid request'],
  [401, 'Invalid bearer token'],
  [403, 'Dealership mismatch'],
  [404, 'Object not found'],
  [409, 'Scheduling or replay conflict'],
  [422, 'Unprocessable request'],
  [429, 'Per-minute quota or counter-key capacity exceeded'],
  [500, 'Internal error'],
  [503, 'Service temporarily unavailable'],
]);
function operation(
  summary: string,
  status: number,
  success: object,
  errors: number[],
  input: FastifySchema = {},
): FastifySchema {
  const response = Object.fromEntries(
    [...errors, 401, 429, 500, 503].map((code) => [
      code,
      {
        description: descriptions.get(code),
        ...(code === 429 || code === 503
          ? { headers: { 'Retry-After': { type: 'integer', minimum: 1 } } }
          : {}),
        ...(code === 401 ? { headers: { 'WWW-Authenticate': { type: 'string' } } } : {}),
        content: { 'application/problem+json': { schema: problem } },
      },
    ]),
  );
  return {
    ...input,
    summary,
    response: {
      ...response,
      [status]: {
        description: 'Success',
        ...(input.headers ? { headers: { Location: { type: 'string' } } } : {}),
        content: { 'application/json': { schema: success } },
      },
    },
  };
}
export const contract = {
  availability: operation(
    'Find available service slots',
    200,
    object({ timeZone: text, slots: array(interval) }),
    [400, 403, 404],
    {
      params,
      querystring: object({ serviceTypeId: uuid, date: { type: 'string', format: 'date' } }),
    },
  ),
  book: operation('Book a service appointment', 201, receipt, [400, 403, 404, 409, 422], {
    headers: key,
    body: object({
      dealershipId: uuid,
      customerId: uuid,
      vehicleId: uuid,
      serviceTypeId: uuid,
      startAt: instant,
    }),
  }),
  list: operation(
    'List appointments in this dealership',
    200,
    object({ appointments: array(appointment) }),
    [400, 403],
    { querystring: object({ dealershipId: uuid }, []) },
  ),
  read: operation('Read an appointment', 200, appointment, [400, 404], { params }),
  cancel: operation('Cancel an appointment', 200, appointment, [400, 403, 404], { params }),
  move: operation(
    'Reschedule an appointment',
    200,
    object({ appointmentId: uuid, version: integer }),
    [400, 403, 404, 409, 422],
    {
      params,
      headers: key,
      body: object({
        dealershipId: uuid,
        startAt: instant,
        expectedVersion: { ...integer, maximum: 2147483647 },
      }),
    },
  ),
};
