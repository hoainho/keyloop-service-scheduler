import type pg from 'pg';
import type { Appointment, LifecycleStore, Move } from '../application/lifecycle.js';
import type { DealershipCalendar } from '../application/ports/calendar.js';
import { BookingFailure } from '../application/booking.js';
import {
  enqueue,
  findAlternatives,
  lockDealer,
  readSchedule,
  reserve,
  saveReceipt,
  verifyDealer,
  writeTransaction,
} from './booking-postgres.js';
import { transaction, unavailable } from './booking-transaction.js';

const columns = `id AS "appointmentId", dealership_id AS "dealershipId", customer_id AS "customerId",
vehicle_id AS "vehicleId", service_type_id AS "serviceTypeId", technician_id AS "technicianId",
bay_id AS "bayId", duration_minutes AS "durationMinutes", start_at AS "startAt", end_at AS "endAt",
status, version, cancelled_at AS "cancelledAt"`;
type Row = Omit<Appointment, 'startAt' | 'endAt' | 'cancelledAt'> & {
  startAt: Date;
  endAt: Date;
  cancelledAt: Date | null;
};
function current(row: Row | undefined): Appointment {
  if (!row) throw new BookingFailure('object_not_found');
  return {
    ...row,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}
async function appointment(c: pg.PoolClient, tenant: string, id: string, lock: boolean) {
  const result = await c.query<Row>(
    `SELECT ${columns} FROM public.appointments WHERE dealership_id=$1 AND id=$2` +
      (lock ? ' FOR NO KEY UPDATE' : ''),
    [tenant, id],
  );
  return current(result.rows[0]);
}
const key = (move: Move) => [move.scope.dealershipId, move.scope.subjectId, 'reschedule', move.key];
export function createLifecycleStore(pool: pg.Pool, calendar: DealershipCalendar): LifecycleStore {
  return {
    list(tenant) {
      return transaction(pool, performance.now() + 4000, 'read', async (c) => {
        const rows = await c.query<Row>(
          `SELECT ${columns} FROM public.appointments WHERE dealership_id=$1 ORDER BY start_at,id`,
          [tenant],
        );
        return rows.rows.map(current);
      });
    },
    get(tenant, id) {
      return transaction(pool, performance.now() + 4000, 'read', (c) =>
        appointment(c, tenant, id, false),
      );
    },
    write(tenant, deadline, work) {
      return writeTransaction(pool, deadline, (c) =>
        work({
          verifyDealer: () => verifyDealer(c, tenant),
          lockDealer: () => lockDealer(c, tenant),
          appointment: (id, lock) => appointment(c, tenant, id, lock),
          reserve: (move) => reserve(c, move.fingerprint, key(move)),
          schedule: (source, move, zone) =>
            readSchedule(
              c,
              calendar,
              { ...source, startAt: move.startAt },
              zone,
              source.appointmentId,
            ),
          async cancel(source) {
            const result = await c.query<Row>(
              `UPDATE public.appointments SET status='cancelled',cancelled_at=statement_timestamp(),version=version+1
            WHERE dealership_id=$1 AND id=$2 AND version=$3 AND status='confirmed' RETURNING ${columns}`,
              [tenant, source.appointmentId, source.version],
            );
            return current(result.rows[0]);
          },
          async move(source, startAt, slot) {
            const result = await c.query<Row>(
              `UPDATE public.appointments SET start_at=$4,end_at=$5,technician_id=$6,bay_id=$7,version=version+1
            WHERE dealership_id=$1 AND id=$2 AND version=$3 AND status='confirmed' RETURNING ${columns}`,
              [
                tenant,
                source.appointmentId,
                source.version,
                startAt,
                calendar.formatUtc(slot.endNs),
                slot.technicianId,
                slot.bayId,
              ],
            );
            return current(result.rows[0]);
          },
          enqueue: (result, type, requestId) =>
            enqueue(c, tenant, result.appointmentId, result.version, type, requestId),
          save: (move, receipt) => saveReceipt(c, key(move), receipt),
        }),
      );
    },
    alternatives(move, nowNs, deadline) {
      return transaction(pool, deadline, 'read', async (c) => {
        const source = await appointment(c, move.scope.dealershipId, move.appointmentId, false);
        return findAlternatives(
          c,
          calendar,
          { ...source, startAt: move.startAt },
          nowNs,
          source.appointmentId,
        );
      }).catch(() => {
        throw unavailable();
      });
    },
  };
}
