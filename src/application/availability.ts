import { availableSlots, type AvailabilityRequest } from '../domain/availability.js';
import type { DealershipCalendar } from './ports/calendar.js';

export interface AvailabilityQuery {
  readonly dealershipId: string;
  readonly serviceTypeId: string;
  readonly date: string;
}
export interface AvailabilitySnapshot extends Omit<AvailabilityRequest, 'nowNs' | 'vehicleBusy'> {
  readonly timeZone: string;
}
export type ReadAvailability = (query: AvailabilityQuery) => Promise<AvailabilitySnapshot | null>;
export class AvailabilityUnavailable extends Error {}

export function createAvailability(
  read: ReadAvailability,
  calendar: DealershipCalendar,
  nowNs: () => bigint,
) {
  return async (query: AvailabilityQuery) => {
    const snapshot = await read(query);
    if (!snapshot) return null;
    const slots = availableSlots({ ...snapshot, nowNs: nowNs() }).map(({ startNs, endNs }) => ({
      startAt: calendar.formatUtc(startNs),
      endAt: calendar.formatUtc(endNs),
    }));
    return { timeZone: snapshot.timeZone, slots };
  };
}
