import { allocatePair, isFree, type UtcInterval } from '../domain/allocation.js';
import type { AvailabilityRequest } from '../domain/availability.js';

export interface BookingInput {
  readonly customerId: string;
  readonly vehicleId: string;
  readonly dealershipId: string;
  readonly serviceTypeId: string;
  readonly startAt: string;
}
export interface BookingScope {
  readonly dealershipId: string;
  readonly subjectId: string;
}
export interface PreparedBooking {
  readonly body: BookingInput;
  readonly namespace: BookingScope & { readonly operation: 'book'; readonly key: string };
  readonly fingerprint: string;
}
export interface Alternatives {
  readonly alternatives: { startAt: string; endAt: string }[];
  readonly asOf: string;
  readonly searchThrough: string;
}
export type BookingCode =
  | 'object_not_found'
  | 'invalid_owner'
  | 'outside_hours'
  | 'past_start'
  | 'slot_unavailable'
  | 'vehicle_conflict'
  | 'idempotency_conflict'
  | 'dependency_unavailable';
export class BookingFailure extends Error {
  constructor(
    readonly code: BookingCode,
    readonly offers?: Alternatives,
  ) {
    super(code);
  }
}
export function chooseBooking(
  snapshot: Omit<AvailabilityRequest, 'nowNs'>,
  startNs: bigint,
  nowNs: bigint,
) {
  if (startNs < nowNs) throw new BookingFailure('past_start');
  const slot: UtcInterval = {
    startNs,
    endNs: startNs + BigInt(snapshot.durationMinutes) * 60_000_000_000n,
  };
  if (!snapshot.openings.some((o) => o.startNs <= startNs && o.endNs >= slot.endNs))
    throw new BookingFailure('outside_hours');
  if (!isFree(snapshot.vehicleBusy ?? [], slot)) throw new BookingFailure('vehicle_conflict');
  const pair = allocatePair(snapshot, snapshot.serviceTypeId, slot);
  if (!pair) throw new BookingFailure('slot_unavailable');
  return { ...pair, ...slot };
}
