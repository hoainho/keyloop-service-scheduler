import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { Temporal } from '@js-temporal/polyfill';
import {
  chooseBooking,
  BookingFailure,
  type PreparedBooking,
  type BookingScope,
} from '../application/booking.js';
import { availableSlots } from '../domain/availability.js';
import { InvalidLocalDate } from '../application/ports/calendar.js';
import { ianaCalendar } from './calendar/iana-calendar.js';
import { readDay } from './availability-postgres.js';
import { BookingAdmission } from './booking-admission.js';
import { transaction, unavailable } from './booking-transaction.js';

export interface BookingOptions {
  readonly pool: pg.Pool;
  readonly scope: BookingScope;
  readonly nowNs: () => bigint;
  readonly appointmentId?: () => string;
}
interface Receipt {
  response: { appointmentId: string };
  location: string;
}

async function reserve(
  c: pg.PoolClient,
  request: PreparedBooking,
  key: string[],
): Promise<Receipt | undefined> {
  // ON CONFLICT locks the competing row even when the expiry predicate is false.
  const reservation = await c.query(
    `INSERT INTO public.idempotency_keys(dealership_id,subject_id,operation,key,fingerprint)
 VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(dealership_id,subject_id,operation,key) DO UPDATE
 SET fingerprint=excluded.fingerprint,created_at=excluded.created_at,expires_at=excluded.expires_at,response=NULL,location=NULL
 WHERE idempotency_keys.expires_at <= clock_timestamp() RETURNING key`,
    [...key, request.fingerprint],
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
  if (stored.fingerprint !== request.fingerprint) throw new BookingFailure('idempotency_conflict');
  return { response: stored.response, location: stored.location };
}

async function attempt(
  c: pg.PoolClient,
  request: PreparedBooking,
  options: BookingOptions,
  requestId: string,
): Promise<Receipt> {
  const { body, namespace } = request;
  const tenant = namespace.dealershipId;
  const key = [tenant, namespace.subjectId, namespace.operation, namespace.key];
  if (!(await c.query('SELECT id FROM public.dealerships WHERE id=$1', [tenant])).rowCount)
    throw new BookingFailure('object_not_found');
  const stored = await reserve(c, request, key);
  if (stored) return stored;
  const {
    rows: [dealer],
  } = await c.query<{ timezone: string }>(
    'SELECT timezone FROM public.dealerships WHERE id=$1 FOR NO KEY UPDATE',
    [tenant],
  );
  if (!dealer) throw new BookingFailure('object_not_found');
  const {
    rows: [vehicle],
  } = await c.query<{ customer_id: string }>(
    `SELECT v.customer_id FROM public.vehicles v JOIN public.customers c ON c.dealership_id=v.dealership_id
 WHERE v.dealership_id=$1 AND v.id=$2 AND c.id=$3`,
    [tenant, body.vehicleId, body.customerId],
  );
  if (!vehicle) throw new BookingFailure('object_not_found');
  if (vehicle.customer_id !== body.customerId) throw new BookingFailure('invalid_owner');
  const instant = Temporal.Instant.from(body.startAt);
  const date = instant.toZonedDateTimeISO(dealer.timezone).toPlainDate().toString();
  const snapshot = await readDay(
    c,
    ianaCalendar,
    { dealershipId: tenant, serviceTypeId: body.serviceTypeId, date },
    body.vehicleId,
  );
  if (!snapshot) throw new BookingFailure('object_not_found');
  const slot = chooseBooking(snapshot, instant.epochNanoseconds, options.nowNs());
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
      snapshot.durationMinutes,
      body.startAt,
      ianaCalendar.formatUtc(slot.endNs),
    ],
  );
  const response = { appointmentId: row!.id };
  const location = '/appointments/' + response.appointmentId;
  await c.query(
    `INSERT INTO public.outbox_events(id,dealership_id,appointment_id,appointment_version,event_type,payload,request_id)
 VALUES($1,$2,$3,1,'AppointmentConfirmed',$4,$5)`,
    [randomUUID(), tenant, response.appointmentId, response, requestId],
  );
  await c.query(
    `UPDATE public.idempotency_keys SET response=$5,location=$6 WHERE dealership_id=$1 AND subject_id=$2 AND operation=$3 AND key=$4`,
    [...key, response, location],
  );
  return { response, location };
}

async function alternatives(c: pg.PoolClient, { body }: PreparedBooking, nowNs: bigint) {
  const {
    rows: [dealer],
  } = await c.query<{ timezone: string }>('SELECT timezone FROM public.dealerships WHERE id=$1', [
    body.dealershipId,
  ]);
  if (!dealer) throw unavailable();
  const start = Temporal.Instant.from(body.startAt);
  let date = start.toZonedDateTimeISO(dealer.timezone).toPlainDate();
  const slots: { startAt: string; endAt: string }[] = [];
  let searchThrough = date.toString();
  for (let day = 0; day < 7 && slots.length < 3; day++, date = date.add({ days: 1 })) {
    searchThrough = date.toString();
    try {
      const snapshot = await readDay(
        c,
        ianaCalendar,
        { dealershipId: body.dealershipId, serviceTypeId: body.serviceTypeId, date: searchThrough },
        body.vehicleId,
      );
      if (!snapshot) throw unavailable();
      for (const slot of availableSlots({
        ...snapshot,
        nowNs: nowNs > start.epochNanoseconds ? nowNs : start.epochNanoseconds,
      }).slice(0, 3 - slots.length)) {
        slots.push({
          startAt: ianaCalendar.formatUtc(slot.startNs),
          endAt: ianaCalendar.formatUtc(slot.endNs),
        });
      }
    } catch (error) {
      if (!(error instanceof InvalidLocalDate)) throw error;
    }
  }
  return { alternatives: slots, asOf: ianaCalendar.formatUtc(nowNs), searchThrough };
}
const exclusions = new Set([
  'appt_bay_no_overlap',
  'appt_technician_no_overlap',
  'appt_vehicle_no_overlap',
]);
export function bookingService(options: BookingOptions, admission: BookingAdmission) {
  return async (request: PreparedBooking, requestId: string) => {
    const deadline = performance.now() + 4000;
    const release = await admission.acquire(request.namespace.dealershipId, deadline);
    let conflict: 'vehicle_conflict' | 'slot_unavailable' | undefined;
    try {
      for (let n = 0; n < 3; n++) {
        try {
          return await transaction(options.pool, deadline, 'write', (c) =>
            attempt(c, request, options, requestId),
          );
        } catch (error) {
          if (
            error instanceof BookingFailure &&
            (error.code === 'vehicle_conflict' || error.code === 'slot_unavailable')
          ) {
            conflict = error.code;
            break;
          }
          if (!(
            error instanceof pg.DatabaseError &&
            (error.code === '40P01' ||
              (error.code === '23P01' && exclusions.has(error.constraint ?? '')))
          ))
            throw error;
        }
      }
    } finally {
      release();
    }
    if (!conflict) throw unavailable();
    const offers = await transaction(
      options.pool,
      Math.min(deadline + 1000, performance.now() + 1000),
      'read',
      (c) => alternatives(c, request, options.nowNs()),
    ).catch(() => {
      throw unavailable();
    });
    throw new BookingFailure(conflict, offers);
  };
}
