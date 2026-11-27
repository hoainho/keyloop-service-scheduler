import type { UtcInterval } from '../../domain/allocation.js';

export interface CalendarDay {
  readonly day: UtcInterval;
  readonly openings: readonly UtcInterval[];
}

/** Maps a dealership's local date and weekly catalog JSON to elapsed UTC intervals. */
export interface DealershipCalendar {
  localDateAt(epochNanoseconds: bigint, timeZone: string, daysAfter?: number): string;
  resolveDay(date: string, timeZone: string, weeklyHours: unknown): CalendarDay;
  formatUtc(epochNanoseconds: bigint): string;
}

export class InvalidLocalDate extends RangeError {}
