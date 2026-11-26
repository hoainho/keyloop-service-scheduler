import { expect, it } from 'vitest';
import fc from 'fast-check';
import { Temporal } from '@js-temporal/polyfill';
import { ianaCalendar } from '../../src/adapters/calendar/iana-calendar.js';
import { availableSlots } from '../../src/domain/availability.js';

const minuteNs = 60_000_000_000n;
const utc = (s: string) => BigInt(Date.parse(s)) * 1_000_000n;
const closed = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const allSunday = { ...closed, sun: [[0, 1440]] };

// The UTC fixtures are independent of the adapter under test. Minutes are elapsed.
const transitions = [
  {
    zone: 'Europe/London',
    date: '2024-03-31',
    midnight: '2024-03-31T00:00:00Z',
    end: '2024-03-31T23:00:00Z',
    bad: 60,
    width: 60,
    elapsed: 1380,
  },
  {
    zone: 'Europe/London',
    date: '2024-10-27',
    midnight: '2024-10-26T23:00:00Z',
    end: '2024-10-28T00:00:00Z',
    bad: 60,
    width: 60,
    elapsed: 1500,
  },
  {
    zone: 'Australia/Lord_Howe',
    date: '2024-10-06',
    midnight: '2024-10-05T13:30:00Z',
    end: '2024-10-06T13:00:00Z',
    bad: 120,
    width: 30,
    elapsed: 1410,
  },
  {
    zone: 'Australia/Lord_Howe',
    date: '2024-04-07',
    midnight: '2024-04-06T13:00:00Z',
    end: '2024-04-07T13:30:00Z',
    bad: 90,
    width: 30,
    elapsed: 1470,
  },
];

it.each(transitions)(
  '$zone $date independently resolves both day starts and the 1440 closing',
  ({ date, zone, midnight, end, elapsed }) => {
    const actual = ianaCalendar.resolveDay(date, zone, allSunday);
    const bounds = { startNs: utc(midnight), endNs: utc(end) };
    expect(actual.day).toEqual(bounds);
    expect(actual.openings).toEqual([bounds]);
    expect(actual.day.endNs - actual.day.startNs).toBe(BigInt(elapsed) * minuteNs);
  },
);

it.each(transitions)(
  '$zone $date rejects either boundary anywhere inside the gap or fold',
  ({ zone, date, bad, width }) => {
    fc.assert(
      fc.property(fc.integer({ min: bad, max: bad + width - 1 }), (m) => {
        for (const interval of [
          [0, m],
          [m, 1440],
        ]) {
          expect(() => ianaCalendar.resolveDay(date, zone, { ...closed, sun: [interval] })).toThrow(
            RangeError,
          );
        }
      }),
      { seed: 42047, numRuns: 36, examples: [[bad], [bad + width - 1]] },
    );
  },
);

it('requires a real ISO local date and a named IANA zone even on closed days', () => {
  for (const value of [
    '2024-02-30',
    '2023-02-29',
    '2024-1-01',
    '20240101',
    '2024-01-01T12:00',
    '2024-01-01[u-ca=iso8601]',
    '2024-01-01\n',
  ]) {
    expect(() => ianaCalendar.resolveDay(value, 'UTC', closed)).toThrow(RangeError);
  }
  for (const value of [
    '',
    'Nowhere/Missing',
    '+01:00',
    '2024-01-01T00:00Z[UTC]',
    ' Europe/London',
  ]) {
    expect(() => ianaCalendar.resolveDay('2024-02-29', value, closed)).toThrow(RangeError);
  }
  expect(ianaCalendar.resolveDay('2024-02-29', 'UTC', closed).openings).toEqual([]);
});

it('validates the entire catalog week, including days outside the request', () => {
  const { sat, ...missing } = closed;
  const invalid = [
    null,
    [],
    missing,
    { ...closed, extra: sat },
    ...[
      false,
      {},
      [1],
      [[0, 1, 2]],
      [[-1, 1]],
      [[2, 1441]],
      [[1, 1]],
      [[2, 1]],
      [['0', 1]],
      [[0, 1.5]],
      [
        [0, 20],
        [19, 30],
      ],
      [
        [10, 15],
        [1, 5],
      ],
    ].map((mon) => ({ ...closed, mon })),
  ];
  for (const hours of invalid)
    expect(() => ianaCalendar.resolveDay('2024-04-07', 'UTC', hours)).toThrow(RangeError);
});

it('selects by the local weekday and retains adjacent intervals across a year boundary', () => {
  const { openings, day } = ianaCalendar.resolveDay('2023-12-31', 'Pacific/Auckland', {
    ...closed,
    sun: [
      [0, 7],
      [7, 33],
      [1380, 1440],
    ],
    mon: [[120, 240]],
  });
  expect(day).toEqual({ startNs: utc('2023-12-30T11:00Z'), endNs: utc('2023-12-31T11:00Z') });
  const minutes: [number, number][] = [
    [0, 7],
    [7, 33],
    [1380, 1440],
  ];
  expect(openings).toEqual(
    minutes.map(([start, end]) => ({
      startNs: day.startNs + BigInt(start) * minuteNs,
      endNs: day.startNs + BigInt(end) * minuteNs,
    })),
  );
});

it('separates the first instant of a civil day from a configured midnight boundary', () => {
  // São Paulo skipped 00:00 through 00:59 on 2018-11-04.
  const date = '2018-11-04';
  const zone = 'America/Sao_Paulo';
  expect(ianaCalendar.resolveDay(date, zone, closed).day.startNs).toBe(utc('2018-11-04T03:00Z'));
  expect(() => ianaCalendar.resolveDay(date, zone, allSunday)).toThrow(RangeError);
  expect(() =>
    ianaCalendar.resolveDay('2018-11-03', zone, { ...closed, sat: [[1380, 1440]] }),
  ).toThrow(RangeError);
  expect(() => ianaCalendar.resolveDay('2011-12-30', 'Pacific/Apia', closed)).toThrow(RangeError);
});

it('serializes UTC without losing nanoseconds or collapsing repeated local times', () => {
  for (const iso of [
    '2024-10-27T00:30:00Z',
    '2024-10-27T01:30:00Z',
    '2024-04-06T14:45:00Z',
    '2024-04-06T15:15:00Z',
  ]) {
    const instant = utc(iso) + 123456789n;
    const encoded = ianaCalendar.formatUtc(instant);
    expect(encoded).toBe(iso.replace('Z', '.123456789Z'));
    expect(Temporal.Instant.from(encoded).epochNanoseconds).toBe(instant);
  }
});

it('checks valid local boundaries on both sides of each transition against explicit UTC offsets', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...transitions),
      fc.integer({ min: 0, max: 1439 }),
      (event, wall) => {
        fc.pre(wall < event.bad - 1 || wall >= event.bad + event.width);
        const { openings } = ianaCalendar.resolveDay(event.date, event.zone, {
          ...closed,
          sun: [[wall, wall + 1]],
        });
        const correction = wall >= event.bad + event.width ? event.elapsed - 1440 : 0;
        const startNs = utc(event.midnight) + BigInt(wall + correction) * minuteNs;
        expect(openings).toEqual([{ startNs, endNs: startNs + minuteNs }]);
      },
    ),
    { seed: 314159, numRuns: 200 },
  );
});

it('matches an independent feasible-grid oracle over transition days and resource calendars', () => {
  const range = fc.record({
    start: fc.integer({ min: 0, max: 1550 }),
    length: fc.integer({ min: 1, max: 360 }),
  });
  const resource = fc.record({ busy: fc.array(range, { maxLength: 3 }), qualified: fc.boolean() });
  const fleet = fc.array(resource, { maxLength: 4 });
  fc.assert(
    fc.property(
      fc.constantFrom(...transitions),
      fc.integer({ min: 5, max: 120 }),
      fc.integer({ min: 0, max: 600 }),
      fleet,
      fleet,
      (event, duration, now, bays, techs) => {
        const anchor = utc(event.midnight);
        const instant = (m: number) => anchor + BigInt(m) * minuteNs;
        const adapt = (r: fc.ArbitraryValue<typeof resource>, index: number) => ({
          id: String(index),
          serviceTypeIds: r.qualified ? ['oil'] : ['major'],
          busy: r.busy.map((b) => ({
            startNs: instant(b.start),
            endNs: instant(b.start + b.length),
          })),
        });
        // Sample minute-by-minute throughout the candidate, independent of the domain's overlap predicate.
        const fits = (r: fc.ArbitraryValue<typeof resource>, start: number) => {
          for (let m = start; m < start + duration; m++)
            if (r.busy.some((b) => m >= b.start && m < b.start + b.length)) return false;
          return true;
        };
        const expected = [];
        for (let m = now; m + duration <= event.elapsed; m++) {
          if (
            m % duration === 0 &&
            bays.some((b) => fits(b, m)) &&
            techs.some((t) => t.qualified && fits(t, m))
          )
            expected.push({ startNs: instant(m), endNs: instant(m + duration) });
        }
        const { openings } = ianaCalendar.resolveDay(event.date, event.zone, allSunday);
        const actual = availableSlots({
          serviceTypeId: 'oil',
          durationMinutes: duration,
          nowNs: instant(now),
          openings,
          bays: bays.map(adapt),
          technicians: techs.map(adapt),
        });
        expect(actual).toEqual(expected);
        let previousEnd = instant(now);
        for (const slot of actual) {
          expect(slot.startNs).toBeGreaterThanOrEqual(previousEnd);
          expect(slot.endNs - slot.startNs).toBe(BigInt(duration) * minuteNs);
          previousEnd = slot.endNs;
        }
      },
    ),
    { seed: 470042, numRuns: 250 },
  );
});

it('keeps the opening anchor when busy bays and qualified technicians touch both ends of a slot', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 15, max: 90 }),
      fc.integer({ min: 1, max: 59 }),
      (duration, offset) => {
        const date = '2024-04-07',
          zone = 'Australia/Lord_Howe';
        const start = 540 + offset;
        const { openings } = ianaCalendar.resolveDay(date, zone, {
          ...closed,
          sun: [[start, start + 3 * duration]],
        });
        const anchor = utc('2024-04-06T22:30:00Z') + BigInt(offset) * minuteNs; // 09:00 + offset, UTC+10:30
        const at = (n: number) => anchor + BigInt(n * duration) * minuteNs;
        const first = { startNs: at(0), endNs: at(1) },
          middle = { startNs: at(1), endNs: at(2) },
          last = { startNs: at(2), endNs: at(3) };
        const args = {
          openings,
          nowNs: anchor,
          durationMinutes: duration,
          serviceTypeId: 'oil',
          bays: [{ id: 'b', busy: [first] }],
          technicians: [
            { id: 't', serviceTypeIds: ['oil'], busy: [last] },
            { id: 'u', serviceTypeIds: [], busy: [] },
          ],
        };
        expect(availableSlots(args)).toEqual([middle]);
        expect(availableSlots({ ...args, nowNs: middle.startNs + 1n })).toEqual([]);
      },
    ),
    { seed: 20260407, numRuns: 100 },
  );
});

it('reads each of the seven lower-case ISO weekday keys', () => {
  const keys = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const hours = Object.fromEntries(keys.map((key, i) => [key, [[i, i + 1]]]));
  for (const [index, day] of ['01', '02', '03', '04', '05', '06', '07'].entries()) {
    const date = `2024-01-${day}`;
    const startNs = utc(`${date}T00:00Z`) + BigInt(index) * minuteNs;
    expect(ianaCalendar.resolveDay(date, 'UTC', hours).openings).toEqual([
      { startNs, endNs: startNs + minuteNs },
    ]);
  }
});
