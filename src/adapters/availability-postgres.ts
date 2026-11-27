import pg from 'pg';
import {
  AvailabilityUnavailable,
  type AvailabilityQuery,
  type ReadAvailability,
} from '../application/availability.js';
import type { DealershipCalendar } from '../application/ports/calendar.js';
import type { UtcInterval } from '../domain/allocation.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function canonical(id: unknown): string {
  if (typeof id !== 'string' || id.length !== 36 || !uuid.test(id))
    throw new RangeError('Invalid catalog UUID');
  return id;
}

function epochNs(micros: unknown): bigint {
  if (typeof micros !== 'string' || !/^-?\d+$/.test(micros))
    throw new RangeError('Invalid occupancy instant');
  return BigInt(micros) * 1000n;
}

export async function readDay(
  client: pg.PoolClient,
  calendar: DealershipCalendar,
  query: AvailabilityQuery,
  vehicleId?: string,
  excludeAppointmentId?: string,
) {
  const tenant = [query.dealershipId];
  const {
    rows: [service],
  } = await client.query<{
    id: string;
    timezone: string;
    weekly_opening_hours: unknown;
    minutes: number;
  }>(
    `SELECT s.id, s.minutes, d.timezone, d.weekly_opening_hours
      FROM public.dealerships d JOIN public.service_types s ON s.dealership_id = d.id
      WHERE d.id = $1 AND s.id = $2`,
    [query.dealershipId, query.serviceTypeId],
  );
  if (!service) return null;
  const serviceTypeId = canonical(service.id);
  const { day, openings } = calendar.resolveDay(
    query.date,
    service.timezone,
    service.weekly_opening_hours,
  );
  const bays = await client.query<{ id: string }>(
    'SELECT id FROM public.bays WHERE dealership_id=$1',
    tenant,
  );
  const skills = await client.query<{ technician_id: string; service_type_id: string }>(
    'SELECT technician_id, service_type_id FROM public.technician_skills WHERE dealership_id=$1',
    tenant,
  );
  const bayMap = new Map<string, { id: string; busy: UtcInterval[] }>();
  for (const bay of bays.rows) {
    const id = canonical(bay.id);
    bayMap.set(id, { id, busy: [] });
  }
  const techMap = new Map<string, { id: string; serviceTypeIds: string[]; busy: UtcInterval[] }>();
  for (const skill of skills.rows) {
    const id = canonical(skill.technician_id);
    const tech = techMap.get(id) ?? { id, serviceTypeIds: [], busy: [] };
    tech.serviceTypeIds.push(canonical(skill.service_type_id));
    techMap.set(id, tech);
  }
  // The default pg timestamp parser truncates fractional milliseconds. Keep exact PG microseconds.
  const busy = await client.query<{
    bay_id: string;
    technician_id: string;
    vehicle_id: string;
    start_us: string;
    end_us: string;
  }>(
    `
    SELECT bay_id,technician_id,vehicle_id,
           (extract(epoch FROM start_at)*1000000)::numeric(24,0)::text AS start_us,
           (extract(epoch FROM end_at)*1000000)::numeric(24,0)::text AS end_us
    FROM public.appointments
    WHERE dealership_id=$1 AND status='confirmed' AND ($4::uuid IS NULL OR id <> $4)
      AND during && tstzrange(to_timestamp($2),to_timestamp($3),'[)')`,
    [
      query.dealershipId,
      Number(day.startNs / 1_000_000_000n),
      Number(day.endNs / 1_000_000_000n),
      excludeAppointmentId ?? null,
    ],
  );
  const vehicleBusy: UtcInterval[] = [];
  for (const row of busy.rows) {
    const block = { startNs: epochNs(row.start_us), endNs: epochNs(row.end_us) };
    if (block.endNs <= block.startNs) throw new RangeError('Invalid occupancy interval');
    const bay = bayMap.get(canonical(row.bay_id));
    const tech = techMap.get(canonical(row.technician_id));
    if (!bay || !tech) throw new RangeError('Occupancy refers to a missing resource');
    if (row.vehicle_id === vehicleId) vehicleBusy.push(block);
    bay.busy.push(block);
    tech.busy.push(block);
  }
  return {
    vehicleBusy,
    timeZone: service.timezone,
    durationMinutes: service.minutes,
    serviceTypeId,
    openings,
    bays: [...bayMap.values()],
    technicians: [...techMap.values()],
  };
}

export function createAvailabilityReader(
  pool: pg.Pool,
  calendar: DealershipCalendar,
): ReadAvailability {
  return async (query) => {
    // Pool checkout has its own 1 s bound, included in this 5 s request budget.
    const deadline = performance.now() + 5000;
    const client = await pool.connect().catch(() => {
      throw new AvailabilityUnavailable();
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onDisconnect: (() => void) | undefined;
    let committed = false;
    try {
      const expired = new Promise<never>((_, reject) => {
        onDisconnect = () => reject(new AvailabilityUnavailable());
        client.on('error', onDisconnect);
        timer = setTimeout(onDisconnect, Math.max(0, deadline - performance.now()));
      });
      const snapshot = async () => {
        await client.query(
          "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = '3500ms'",
        );
        const result = await readDay(client, calendar, query);
        await client.query('COMMIT');
        return result;
      };
      const result = await Promise.race([snapshot(), expired]);
      committed = true;
      return result;
    } catch (error) {
      if (error instanceof pg.DatabaseError && /^(08|53|57|58|55P03)/.test(error.code ?? '')) {
        throw new AvailabilityUnavailable();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (onDisconnect) client.off('error', onDisconnect);
      // Disconnecting an active transaction rolls it back. Never reuse an expired client.
      client.release(!committed);
    }
  };
}
