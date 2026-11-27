import { expect, it } from 'vitest';
import { availableSlots, type AvailabilityRequest } from '../../src/domain/availability.js';
import type { ResourceSnapshot, UtcInterval } from '../../src/domain/allocation.js';

const minute = 60_000_000_000n;
const ns = (minutes: number) => BigInt(minutes) * minute;
const span = (start: number, end: number) => ({ startNs: ns(start), endNs: ns(end) });
const free: ResourceSnapshot = {
  technicians: [{ id: 'tech', serviceTypeIds: ['oil'], busy: [] }],
  bays: [{ id: 'bay', busy: [] }],
};
const request: AvailabilityRequest = {
  ...free,
  serviceTypeId: 'oil',
  durationMinutes: 10,
  nowNs: ns(0),
  openings: [span(0, 50)],
};

it('terminates after exhausting a finite opening', () => {
  // A bounded observer converts a backwards, unbounded grid walk into an assertion.
  // The two-slot input permits ample extra boundary reads for other implementations.
  let reads = 0;
  const opening = {
    startNs: ns(0),
    get endNs() {
      expect(++reads, 'finite opening must terminate').toBeLessThan(64);
      return ns(20);
    },
  };
  expect(availableSlots({ ...request, openings: [opening] })).toEqual([span(0, 10), span(10, 20)]);
});

it('sorts and deduplicates opening intervals and anchors the grid separately at each opening', () => {
  const openings = Object.freeze([span(36, 61), span(2, 15), span(15, 27), span(2, 15)]);
  expect(availableSlots({ ...request, openings })).toEqual([
    span(2, 12),
    span(15, 25),
    span(36, 46),
    span(46, 56),
  ]);
});

it('rejects distinct overlapping, empty and reversed openings', () => {
  for (const openings of [
    [span(10, 22), span(2, 12)],
    [span(1, 1)],
    [span(7, 1)],
    [span(1, 5), span(1, 9)],
  ]) {
    expect(() => availableSlots({ ...request, openings })).toThrow(RangeError);
  }
});

it('rejects non-positive or non-whole service durations even on a closed day', () => {
  for (const durationMinutes of [0, -1, 0.5, NaN, Infinity]) {
    expect(() => availableSlots({ ...request, openings: [], durationMinutes })).toThrow(RangeError);
  }
});

it('uses elapsed minutes, includes now and exact closing, excludes a start one instant in the past', () => {
  const origin = 1_792_500_000_000_000_000n;
  const slots = [span(2, 12), span(12, 22), span(22, 32)].map((slot) => ({
    startNs: origin + slot.startNs,
    endNs: origin + slot.endNs,
  }));
  const input = {
    ...request,
    openings: [{ startNs: origin + ns(2), endNs: origin + ns(32) }],
    nowNs: origin + ns(12),
  };
  expect(availableSlots(input)).toEqual(slots.slice(1));
  expect(availableSlots({ ...input, nowNs: input.nowNs + 1n })).toEqual(slots.slice(2));
  expect(availableSlots({ ...input, nowNs: origin + ns(32) })).toEqual([]);
});

it('cannot splice partially free resources or bridge a break to finish the service', () => {
  const busyFirst = [span(2, 5)];
  const busySecond = [span(5, 10)];
  const bays = [
    { id: 'one', busy: busyFirst },
    { id: 'two', busy: busySecond },
  ];
  const technicians = bays.map((bay) => ({ ...bay, serviceTypeIds: ['oil'] }));
  const openings = [span(0, 15), span(16, 22), span(30, 40)];
  const expected = [span(30, 40)];
  expect(availableSlots({ ...request, openings, bays })).toEqual(expected);
  expect(
    availableSlots({
      ...request,
      openings,
      technicians: [...technicians, { id: 'other', serviceTypeIds: ['inspection'], busy: [] }],
    }),
  ).toEqual(expected);
});

it('applies known vehicle occupancy to alternatives while resource-only availability includes those slots', () => {
  const openings = [span(0, 30)];
  expect(availableSlots({ ...request, openings, vehicleBusy: [span(10, 20)] })).toEqual([
    span(0, 10),
    span(20, 30),
  ]);
  expect(availableSlots({ ...request, openings })).toEqual([
    span(0, 10),
    span(10, 20),
    span(20, 30),
  ]);
});

// Fixed integer-minute fixtures let the oracle inspect each occupied minute,
// independently of the domain's interval predicates and candidate iterator.
it('matches an exhaustive minute-grid oracle and invariants (seed 0x7a310c)', () => {
  let state = 0x7a310c;
  const roll = (count: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 0x100000000) * count);
  };
  function busy(): UtcInterval[] {
    return Array.from({ length: roll(4) }, () => {
      const start = roll(60);
      return span(start, start + 1 + roll(12));
    });
  }
  function freeThroughout(blocked: readonly UtcInterval[], start: number, duration: number) {
    for (let time = start; time < start + duration; time++) {
      if (blocked.some((b) => ns(time) >= b.startNs && ns(time) < b.endNs)) return false;
    }
    return true;
  }
  for (let sample = 0; sample < 250; sample++) {
    const openings = [span(roll(6), 15 + roll(15)), span(30 + roll(8), 45 + roll(16))];
    const durationMinutes = 1 + roll(12);
    const nowNs = ns(roll(48));
    const bays = Array.from({ length: roll(4) }, (_, id) => ({ id: String(id), busy: busy() }));
    const technicians = Array.from({ length: roll(5) }, (_, id) => ({
      id: String(id),
      serviceTypeIds: roll(3) ? ['oil'] : ['major'],
      busy: busy(),
    }));
    const vehicleBusy = busy();
    const input = { ...request, nowNs, durationMinutes, openings, technicians, bays, vehicleBusy };
    const expected = [];
    for (let start = 0; start < 60; start++) {
      const slot = span(start, start + durationMinutes);
      if (slot.startNs < nowNs) continue;
      const onGrid = openings.some(
        (open) =>
          slot.startNs >= open.startNs &&
          slot.endNs <= open.endNs &&
          (slot.startNs - open.startNs) % ns(durationMinutes) === 0n,
      );
      if (
        onGrid &&
        freeThroughout(vehicleBusy, start, durationMinutes) &&
        bays.some((b) => freeThroughout(b.busy, start, durationMinutes)) &&
        technicians.some(
          (t) => t.serviceTypeIds.includes('oil') && freeThroughout(t.busy, start, durationMinutes),
        )
      )
        expected.push(slot);
    }
    const actual = availableSlots(input);
    expect(actual, `case ${sample}`).toEqual(expected);
    let previousEnd = nowNs;
    for (const slot of actual) {
      expect(slot.startNs).toBeGreaterThanOrEqual(previousEnd);
      expect(slot.endNs - slot.startNs).toBe(ns(durationMinutes));
      previousEnd = slot.endNs;
    }
    expect(
      availableSlots({
        ...input,
        openings: [...openings].reverse(),
        bays: [...bays].reverse(),
        technicians: [...technicians].reverse(),
      }),
    ).toEqual(actual);
  }
});
