import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { traced, currentTraceparent } from './observability/spans.js';
import {
  ConcurrentScheduleWrite,
  type BookingStore,
  type BookingTransaction,
  type Receipt,
  BookingFailure,
  type PreparedBooking,
  type BookingInput,
} from '../application/booking.js';
import { availableSlots } from '../domain/availability.js';
import { InvalidLocalDate, type DealershipCalendar } from '../application/ports/calendar.js';
import { readDay } from './availability-postgres.js';
import { transaction, unavailable } from './booking-transaction.js';

export interface BookingOptions {
  readonly pool: pg.Pool;
  readonly nowNs: () => bigint;
  readonly appointmentId?: () => string;
}

export async function reserve(
  c: pg.PoolClient,
  fingerprint: string,
  key: string[],
): Promise<Receipt | undefined> {
  // ON CONFLICT locks the competing row even when the expiry predicate is false.
  const reservation = await c.query(
    `INSERT INTO public.idempotency_keys(dealership_id,subject_id,operation,key,fingerprint)
 VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(dealership_id,subject_id,operation,key) DO UPDATE
 SET fingerprint=excluded.fingerprint,created_at=excluded.created_at,expires_at=excluded.expires_at,response=NULL,location=NULL
 WHERE idempotency_keys.expires_at <= clock_timestamp() RETURNING key`,
    [...key, fingerprint],
  );
  if (reservation.rowCount) return;
  const {
    rows: [stored],
  } = await c.query<Receipt & { fingerprint: string }>(
    `SELECT fingerprint,response,location FROM public.idempotency_keys
 WHERE dealership_id=$1 AND subject_id=$2 AND operation=$3 AND key=$4`,
    key,
  );
  if (!stored || !stored.response || !stored.location)
    throw new Error('Incomplete booking receipt');
  if (stored.fingerprint !== fingerprint) throw new BookingFailure('idempotency_conflict');
  return { replayed: true, response: stored.response, location: stored.location };
}

export type ScheduleInput = Pick<
  BookingInput,
  'dealershipId' | 'serviceTypeId' | 'vehicleId' | 'startAt'
>;
export async function verifyDealer(c: pg.PoolClient, tenant: string) {
  if (!(await c.query('SELECT id FROM public.dealerships WHERE id=$1', [tenant])).rowCount)
    throw new BookingFailure('object_not_found');
}
export async function lockDealer(c: pg.PoolClient, tenant: string) {
  const {
    rows: [dealer],
  } = await c.query<{ timezone: string }>(
    'SELECT timezone FROM public.dealerships WHERE id=$1 FOR NO KEY UPDATE',
    [tenant],
  );
  if (!dealer) throw new BookingFailure('object_not_found');
  return dealer.timezone;
}
export async function readSchedule(
  c: pg.PoolClient,
  calendar: DealershipCalendar,
  body: ScheduleInput,
  timeZone: string,
  excludeAppointmentId?: string,
) {
  const startNs = BigInt(Date.parse(body.startAt)) * 1_000_000n;
  const date = calendar.localDateAt(startNs, timeZone);
  const snapshot = await readDay(
    c,
    calendar,
    { dealershipId: body.dealershipId, serviceTypeId: body.serviceTypeId, date },
    body.vehicleId,
    excludeAppointmentId,
  );
  if (!snapshot) throw new BookingFailure('object_not_found');
  return { snapshot, startNs };
}
export async function enqueue(
  c: pg.PoolClient,
  tenant: string,
  appointmentId: string,
  version: number,
  eventType: 'AppointmentConfirmed' | 'AppointmentCancelled' | 'AppointmentRescheduled',
  requestId: string,
) {
  await traced('outbox.enqueue', () =>
    c.query(
      `INSERT INTO public.outbox_events(id,dealership_id,appointment_id,appointment_version,event_type,payload,request_id,traceparent)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        randomUUID(),
        tenant,
        appointmentId,
        version,
        eventType,
        { appointmentId },
        requestId,
        currentTraceparent(),
      ],
    ),
  );
}
export async function saveReceipt(
  c: pg.PoolClient,
  key: string[],
  { response, location }: Receipt,
) {
  await c.query(
    `UPDATE public.idempotency_keys SET response=$5,location=$6 WHERE dealership_id=$1 AND subject_id=$2 AND operation=$3 AND key=$4`,
    [...key, response, location],
  );
}

function commands(
  c: pg.PoolClient,
  request: PreparedBooking,
  options: BookingOptions,
  calendar: DealershipCalendar,
  requestId: string,
): BookingTransaction {
  const { body, namespace } = request;
  const tenant = namespace.dealershipId;
  const key = [tenant, namespace.subjectId, namespace.operation, namespace.key];
  return {
    async verifyDealer() {
      await verifyDealer(c, tenant);
    },
    reserve: () => reserve(c, request.fingerprint, key),
    async lockDealer() {
      return lockDealer(c, tenant);
    },
    async readSchedule(timeZone) {
      const {
        rows: [vehicle],
      } = await c.query<{ customer_id: string }>(
        `SELECT v.customer_id FROM public.vehicles v JOIN public.customers c ON c.dealership_id=v.dealership_id
 WHERE v.dealership_id=$1 AND v.id=$2 AND c.id=$3`,
        [tenant, body.vehicleId, body.customerId],
      );
      if (!vehicle) throw new BookingFailure('object_not_found');
      if (vehicle.customer_id !== body.customerId) throw new BookingFailure('invalid_owner');
      return readSchedule(c, calendar, body, timeZone);
    },
    async insert(slot, duration) {
      const {
        rows: [row],
      } = await c.query<{ id: string }>(
        `INSERT INTO public.appointments
 (id,dealership_id,customer_id,vehicle_id,service_type_id,technician_id,bay_id,duration_minutes,start_at,end_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [
          (options.appointmentId ?? randomUUID)(),
          tenant,
          body.customerId,
          body.vehicleId,
          body.serviceTypeId,
          slot.technicianId,
          slot.bayId,
          duration,
          body.startAt,
          calendar.formatUtc(slot.endNs),
        ],
      );
      return row!.id;
    },
    async enqueueConfirmed(appointmentId) {
      await enqueue(c, tenant, appointmentId, 1, 'AppointmentConfirmed', requestId);
    },
    async saveReceipt({ response, location }) {
      await saveReceipt(c, key, { response, location });
    },
  };
}

export async function findAlternatives(
  c: pg.PoolClient,
  calendar: DealershipCalendar,
  body: ScheduleInput,
  nowNs: bigint,
  excludeAppointmentId?: string,
) {
  const {
    rows: [dealer],
  } = await c.query<{ timezone: string }>('SELECT timezone FROM public.dealerships WHERE id=$1', [
    body.dealershipId,
  ]);
  if (!dealer) throw unavailable();
  const startNs = BigInt(Date.parse(body.startAt)) * 1_000_000n;
  const slots: { startAt: string; endAt: string }[] = [];
  const earliest = excludeAppointmentId ? nowNs + 1n : nowNs;
  let searchThrough = calendar.localDateAt(startNs, dealer.timezone);
  for (let day = 0; day < 7 && slots.length < 3; day++) {
    searchThrough = calendar.localDateAt(startNs, dealer.timezone, day);
    try {
      const snapshot = await readDay(
        c,
        calendar,
        { dealershipId: body.dealershipId, serviceTypeId: body.serviceTypeId, date: searchThrough },
        body.vehicleId,
        excludeAppointmentId,
      );
      if (!snapshot) throw unavailable();
      for (const slot of availableSlots({
        ...snapshot,
        nowNs: earliest > startNs ? earliest : startNs,
      }).slice(0, 3 - slots.length)) {
        slots.push({
          startAt: calendar.formatUtc(slot.startNs),
          endAt: calendar.formatUtc(slot.endNs),
        });
      }
    } catch (error) {
      if (!(error instanceof InvalidLocalDate)) throw error;
    }
  }
  return { alternatives: slots, asOf: calendar.formatUtc(nowNs), searchThrough };
}
const exclusions = new Set([
  'appt_bay_no_overlap',
  'appt_technician_no_overlap',
  'appt_vehicle_no_overlap',
]);
export async function writeTransaction<T>(
  pool: pg.Pool,
  deadline: number,
  work: (client: pg.PoolClient) => Promise<T>,
) {
  try {
    return await transaction(pool, deadline, 'write', work);
  } catch (error) {
    if (
      error instanceof pg.DatabaseError &&
      (error.code === '40P01' || (error.code === '23P01' && exclusions.has(error.constraint ?? '')))
    )
      throw new ConcurrentScheduleWrite();
    throw error;
  }
}
export function createBookingStore(
  options: BookingOptions,
  calendar: DealershipCalendar,
): BookingStore {
  return {
    async write(request, requestId, deadline, work) {
      return writeTransaction(options.pool, deadline, (client) =>
        work(commands(client, request, options, calendar, requestId)),
      );
    },
    alternatives(request, nowNs, deadline) {
      return transaction(options.pool, deadline, 'read', (client) =>
        findAlternatives(client, calendar, request.body, nowNs),
      ).catch(() => {
        throw unavailable();
      });
    },
  };
}
