import type { BookingAdmission } from './booking-admission.js';
import {
  BookingFailure,
  chooseBooking,
  runScheduledMutation,
  type Alternatives,
  type BookingScope,
  type Receipt,
} from './booking.js';
import type { AvailabilityRequest } from '../domain/availability.js';

export interface Appointment {
  appointmentId: string;
  dealershipId: string;
  customerId: string;
  vehicleId: string;
  serviceTypeId: string;
  technicianId: string;
  bayId: string;
  durationMinutes: number;
  startAt: string;
  endAt: string;
  version: number;
  status: 'confirmed' | 'cancelled';
  cancelledAt: string | null;
}
export interface Move {
  appointmentId: string;
  scope: BookingScope;
  key: string;
  fingerprint: string;
  expectedVersion: number;
  startAt: string;
}
type Slot = ReturnType<typeof chooseBooking>;
interface LifecycleTransaction {
  verifyDealer(): Promise<void>;
  appointment(id: string, lock: boolean): Promise<Appointment>;
  lockDealer(): Promise<string>;
  reserve(move: Move): Promise<Receipt | undefined>;
  schedule(
    source: Appointment,
    move: Move,
    zone: string,
  ): Promise<{ snapshot: Omit<AvailabilityRequest, 'nowNs'>; startNs: bigint }>;
  cancel(source: Appointment): Promise<Appointment>;
  move(source: Appointment, startAt: string, slot: Slot): Promise<Appointment>;
  enqueue(
    result: Appointment,
    type: 'AppointmentCancelled' | 'AppointmentRescheduled',
    requestId: string,
  ): Promise<void>;
  save(move: Move, receipt: Receipt): Promise<void>;
}
export interface LifecycleStore {
  list(tenant: string): Promise<Appointment[]>;
  get(tenant: string, id: string): Promise<Appointment>;
  write<T>(
    tenant: string,
    deadline: number,
    work: (tx: LifecycleTransaction) => Promise<T>,
  ): Promise<T>;
  alternatives(move: Move, nowNs: bigint, deadline: number): Promise<Alternatives>;
}
export function createLifecycle(
  store: LifecycleStore,
  admission: BookingAdmission,
  nowNs: () => bigint,
) {
  return {
    list: store.list,
    get: store.get,
    cancel(tenant: string, id: string, requestId: string) {
      return runScheduledMutation(admission, tenant, (deadline) =>
        store.write(tenant, deadline, async (tx) => {
          await tx.lockDealer();
          const before = await tx.appointment(id, true);
          if (before.status === 'cancelled') return before;
          const after = await tx.cancel(before);
          await tx.enqueue(after, 'AppointmentCancelled', requestId);
          return after;
        }),
      );
    },
    reschedule(move: Move, requestId: string) {
      const tenant = move.scope.dealershipId;
      return runScheduledMutation(
        admission,
        tenant,
        (deadline) =>
          store.write(tenant, deadline, async (tx) => {
            await tx.verifyDealer();
            await tx.appointment(move.appointmentId, false);
            const replay = await tx.reserve(move);
            if (replay) return replay;
            const zone = await tx.lockDealer();
            const source = await tx.appointment(move.appointmentId, true);
            if (source.status !== 'confirmed') throw new BookingFailure('invalid_lifecycle');
            if (source.version !== move.expectedVersion)
              throw new BookingFailure('version_conflict');
            const { snapshot, startNs } = await tx.schedule(source, move, zone);
            // The first instant eligible for a move is strictly after the sampled clock.
            const slot = chooseBooking(snapshot, startNs, nowNs() + 1n);
            const result = await tx.move(source, move.startAt, slot);
            await tx.enqueue(result, 'AppointmentRescheduled', requestId);
            const receipt = {
              response: { appointmentId: result.appointmentId, version: result.version },
              location: '/appointments/' + result.appointmentId,
            };
            await tx.save(move, receipt);
            return receipt;
          }),
        (deadline) => store.alternatives(move, nowNs(), deadline),
      );
    },
  };
}
