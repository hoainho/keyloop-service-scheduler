import { createHash } from 'node:crypto';

import type { BookingInput, BookingScope, PreparedBooking } from '../../application/booking.js';
export type { BookingInput } from '../../application/booking.js';

export class BookingInputError extends Error {
  readonly status: 400 | 403;

  constructor(readonly code: 'invalid_request' | 'tenant_mismatch') {
    super(code);
    this.status = code === 'tenant_mismatch' ? 403 : 400;
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wholeMinute =
  /^(\d{4}-\d{2}-\d{2})t(?:[01]\d|2[0-3]):[0-5]\d:00(?:\.0+|)(?:z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;

function canonicalId(value: string): string {
  if (!uuid.test(value)) throw new BookingInputError('invalid_request');
  return value.toLowerCase();
}

function utcMinute(value: string): string {
  const date = wholeMinute.exec(value)?.[1];
  if (!date) throw new BookingInputError('invalid_request');

  // Date parsing can silently roll February 30 into March. Check the local calendar
  // day before converting the offset, which can itself legitimately change the day.
  if (new Date(date + 'T00:00:00Z').getUTCDate() !== Number(date.slice(8))) {
    throw new BookingInputError('invalid_request');
  }
  const utc = new Date(value).toISOString();
  if (utc.length !== 24) throw new BookingInputError('invalid_request'); // RFC3339 four-digit year
  return utc;
}

/** Called after strict body/header parsing and trusted scope resolution, before checkout. */
export function prepareBooking(
  input: BookingInput,
  trusted: BookingScope,
  key: string,
): PreparedBooking {
  if (key.length < 1 || key.length > 128 || /[^ -~]/.test(key)) {
    throw new BookingInputError('invalid_request');
  }
  const body: BookingInput = {
    customerId: canonicalId(input.customerId),
    vehicleId: canonicalId(input.vehicleId),
    dealershipId: canonicalId(input.dealershipId),
    serviceTypeId: canonicalId(input.serviceTypeId),
    startAt: utcMinute(input.startAt),
  };
  if (
    !uuid.test(trusted.dealershipId) ||
    typeof trusted.subjectId !== 'string' ||
    !/^\P{Cc}{1,128}$/u.test(trusted.subjectId)
  ) {
    throw new Error('Invalid trusted booking scope');
  }
  const dealershipId = trusted.dealershipId.toLowerCase();
  if (body.dealershipId !== dealershipId) throw new BookingInputError('tenant_mismatch');

  const operation = 'book' as const;
  const content = JSON.stringify([
    operation,
    body.customerId,
    body.vehicleId,
    body.dealershipId,
    body.serviceTypeId,
    body.startAt,
  ]);
  return {
    body,
    namespace: { dealershipId, subjectId: trusted.subjectId, operation, key },
    fingerprint: createHash('sha256').update(content).digest('hex'),
  };
}
