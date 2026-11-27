import { Temporal } from '@js-temporal/polyfill';
import { InvalidLocalDate, type DealershipCalendar } from '../../application/ports/calendar.js';

const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Minutes = [number, number];

function hoursForWeekday(weeklyHours: unknown, weekday: number): Minutes[] {
  if (weeklyHours === null || typeof weeklyHours !== 'object' || Array.isArray(weeklyHours)) {
    throw new RangeError('Expected a weekly opening-hours object');
  }
  const days = new Map<string, unknown>(Object.entries(weeklyHours));
  if (days.size !== weekdays.length) throw new RangeError('Expected seven weekday entries');

  const selected: Minutes[] = [];
  for (const [index, key] of weekdays.entries()) {
    const intervals = days.get(key);
    if (!Array.isArray(intervals)) throw new RangeError(`Expected opening intervals for ${key}`);
    let previousClose = 0;
    for (const interval of intervals) {
      if (!Array.isArray(interval) || interval.length !== 2) {
        throw new RangeError(`Expected a pair of minute endpoints for ${key}`);
      }
      const [open, close] = interval;
      if (
        !Number.isInteger(open) ||
        !Number.isInteger(close) ||
        open < previousClose ||
        open >= close ||
        close > 1440
      ) {
        throw new RangeError(`Expected ordered, nonoverlapping intervals within ${key}`);
      }
      previousClose = close;
      if (weekday === index + 1) selected.push([open, close]);
    }
  }
  return selected;
}

export const ianaCalendar: DealershipCalendar = {
  localDateAt(epochNanoseconds, timeZone, daysAfter = 0) {
    return Temporal.Instant.fromEpochNanoseconds(epochNanoseconds)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate()
      .add({ days: daysAfter })
      .toString();
  },
  resolveDay(date, timeZone, weeklyHours) {
    if (typeof date !== 'string' || date.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new RangeError('Expected a local date in YYYY-MM-DD format');
    }
    if (typeof timeZone !== 'string' || !/^[a-z][a-z\d._/+-]*$/i.test(timeZone)) {
      throw new RangeError('Expected a named IANA time zone');
    }
    const local = Temporal.PlainDate.from(date);
    const first = local.toZonedDateTime(timeZone);
    if (!first.toPlainDate().equals(local))
      throw new InvalidLocalDate('Local date does not exist in this zone');
    const next = local.add({ days: 1 }).toZonedDateTime(timeZone);

    // Calendar-day bounds can use the first actual instant after a skipped midnight.
    // Configured endpoints describe exact wall times, including 1440 on the following date.
    const midnight = local.toPlainDateTime();
    const boundary = (minutes: number) =>
      midnight.add({ minutes }).toZonedDateTime(timeZone, { disambiguation: 'reject' })
        .epochNanoseconds;
    const openings = hoursForWeekday(weeklyHours, local.dayOfWeek).map(([open, close]) => ({
      startNs: boundary(open),
      endNs: boundary(close),
    }));
    return { day: { startNs: first.epochNanoseconds, endNs: next.epochNanoseconds }, openings };
  },
  formatUtc(epochNanoseconds) {
    return Temporal.Instant.fromEpochNanoseconds(epochNanoseconds).toString();
  },
};
