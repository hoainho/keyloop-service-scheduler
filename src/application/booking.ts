import type { BookingAdmission } from './booking-admission.js';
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
  | 'version_conflict'
  | 'invalid_lifecycle'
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

export interface Receipt {
  replayed?: boolean;
  response: { appointmentId: string };
  location: string;
}
type Schedule = ReturnType<typeof chooseBooking>;
export interface BookingTransaction {
  verifyDealer(): Promise<void>;
  reserve(): Promise<Receipt | undefined>;
  lockDealer(): Promise<string>;
  readSchedule(
    timeZone: string,
  ): Promise<{ snapshot: Omit<AvailabilityRequest, 'nowNs'>; startNs: bigint }>;
  insert(slot: Schedule, duration: number): Promise<string>;
  enqueueConfirmed(appointmentId: string): Promise<void>;
  saveReceipt(receipt: Receipt): Promise<void>;
}
export interface BookingStore {
  write(
    request: PreparedBooking,
    requestId: string,
    deadline: number,
    work: (tx: BookingTransaction) => Promise<Receipt>,
  ): Promise<Receipt>;
  alternatives(request: PreparedBooking, nowNs: bigint, deadline: number): Promise<Alternatives>;
}
export class ConcurrentScheduleWrite extends Error {}
export function createBooking(
  store: BookingStore,
  admission: BookingAdmission,
  nowNs: () => bigint,
) {
  return async (request: PreparedBooking, requestId: string) => {
    return runScheduledMutation(
      admission,
      request.namespace.dealershipId,
      (deadline) =>
        store.write(request, requestId, deadline, async (tx) => {
          await tx.verifyDealer();
          const replay = await tx.reserve();
          if (replay) return replay;
          const zone = await tx.lockDealer();
          const { snapshot, startNs } = await tx.readSchedule(zone);
          const slot = chooseBooking(snapshot, startNs, nowNs());
          const appointmentId = await tx.insert(slot, snapshot.durationMinutes);
          await tx.enqueueConfirmed(appointmentId);
          const receipt = {
            response: { appointmentId },
            location: '/appointments/' + appointmentId,
          };
          await tx.saveReceipt(receipt);
          return receipt;
        }),
      (deadline) => store.alternatives(request, nowNs(), deadline),
    );
  };
}

// Admission, the whole-transaction retry budget and post-rollback alternatives
// are shared by every schedule writer.
export async function runScheduledMutation<T>(
  admission: BookingAdmission,
  tenant: string,
  work: (deadline: number) => Promise<T>,
  alternatives?: (deadline: number) => Promise<Alternatives>,
): Promise<T> {
  const deadline = performance.now() + 4000;
  const release = await admission.acquire(tenant, deadline);
  let conflict: BookingCode | undefined;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await work(deadline);
      } catch (error) {
        if (
          error instanceof BookingFailure &&
          alternatives &&
          (error.code === 'vehicle_conflict' ||
            error.code === 'slot_unavailable' ||
            error.code === 'version_conflict')
        ) {
          conflict = error.code;
          break;
        }
        if (!(error instanceof ConcurrentScheduleWrite)) throw error;
      }
    }
  } finally {
    release();
  }
  if (!conflict || !alternatives) throw new BookingFailure('dependency_unavailable');
  throw new BookingFailure(
    conflict,
    await alternatives(Math.min(performance.now() + 1000, deadline + 1000)),
  );
}
