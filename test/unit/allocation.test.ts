import { describe, expect, it } from 'vitest';
import {
  allocatePair,
  type ResourceSnapshot,
  type UtcInterval,
} from '../../src/domain/allocation.js';

const a = '00000000-0000-4000-8000-000000000001';
const b = '00000000-0000-4000-8000-000000000002';
const bay1 = '00000000-0000-4000-8000-000000000011';
const bay2 = '00000000-0000-4000-8000-000000000012';
const minute = 60_000_000_000n;
const oil = { startNs: minute, endNs: 61n * minute };
const inspection = { startNs: minute, endNs: 31n * minute };

function fleet(skillsA: string[], skillsB: string[]): ResourceSnapshot {
  return {
    bays: [
      { id: bay2, busy: [] },
      { id: bay1, busy: [] },
    ],
    technicians: [
      { id: b, serviceTypeIds: skillsB, busy: [] },
      { id: a, serviceTypeIds: skillsA, busy: [] },
    ],
  };
}

function reserve(
  resources: ResourceSnapshot,
  pair: { bayId: string; technicianId: string },
  slot: UtcInterval,
) {
  return {
    bays: resources.bays.map((bay) =>
      bay.id === pair.bayId ? { ...bay, busy: [...bay.busy, slot] } : bay,
    ),
    technicians: resources.technicians.map((tech) =>
      tech.id === pair.technicianId ? { ...tech, busy: [...tech.busy, slot] } : tech,
    ),
  };
}

describe('allocation within one dealership snapshot', () => {
  it.each([true, false])('SCARCE-SKILL-ORDER oil first = %s', (oilFirst) => {
    const resources = fleet(['oil', 'inspection'], ['oil']);
    const firstSlot = oilFirst ? oil : inspection;
    const firstPair = allocatePair(resources, oilFirst ? 'oil' : 'inspection', firstSlot);
    expect(firstPair).toEqual({ technicianId: oilFirst ? b : a, bayId: bay1 });
    const afterFirst = reserve(resources, firstPair!, firstSlot);
    expect(
      allocatePair(afterFirst, oilFirst ? 'inspection' : 'oil', oilFirst ? inspection : oil),
    ).toEqual({ technicianId: oilFirst ? a : b, bayId: bay2 });
  });

  it('EQUAL-SKILL-TIE counts distinct skills then compares UUIDs regardless of row order', () => {
    const resources = fleet(['oil', 'inspection', 'oil'], ['oil', 'major']);
    for (const snapshot of [
      resources,
      { bays: [...resources.bays].reverse(), technicians: [...resources.technicians].reverse() },
    ]) {
      expect(allocatePair(snapshot, 'oil', oil)).toEqual({ technicianId: a, bayId: bay1 });
    }
  });

  it('documents the equal-skill limit: the first oil booking can exhaust inspection capacity', () => {
    const resources = fleet(['oil', 'inspection'], ['oil', 'major']);
    const first = allocatePair(resources, 'oil', oil);
    expect(first).toEqual({ technicianId: a, bayId: bay1 });
    expect(allocatePair(reserve(resources, first!, oil), 'inspection', inspection)).toBeNull();
    const otherChoice = reserve(resources, { technicianId: b, bayId: bay1 }, oil);
    expect(allocatePair(otherChoice, 'inspection', inspection)).toEqual({
      technicianId: a,
      bayId: bay2,
    });
  });

  it('requires one qualified technician and one bay free for the entire half-open interval', () => {
    const inside = { startNs: oil.endNs - 1n, endNs: oil.endNs };
    const touching = [
      { startNs: 0n, endNs: oil.startNs },
      { startNs: oil.endNs, endNs: oil.endNs + 1n },
    ];
    const resources = {
      bays: [
        { id: bay1, busy: [inside] },
        { id: bay2, busy: touching },
      ],
      technicians: [
        { id: a, serviceTypeIds: ['inspection'], busy: [] },
        { id: b, serviceTypeIds: ['oil'], busy: touching },
      ],
    };
    expect(allocatePair(resources, 'oil', oil)).toEqual({ technicianId: b, bayId: bay2 });
    expect(allocatePair(resources, 'major', oil)).toBeNull();
    expect(
      allocatePair({ ...resources, bays: [{ id: bay2, busy: [inside] }] }, 'oil', oil),
    ).toBeNull();
    expect(
      allocatePair(
        { ...resources, technicians: [{ id: b, serviceTypeIds: ['oil'], busy: [inside] }] },
        'oil',
        oil,
      ),
    ).toBeNull();
  });

  it('rejects an empty or reversed requested interval', () => {
    for (const endNs of [oil.startNs, oil.startNs - 1n]) {
      expect(() => allocatePair(fleet(['oil'], ['oil']), 'oil', { ...oil, endNs })).toThrow(
        RangeError,
      );
    }
  });
});

it('SCARCE-SKILL-CATALOG replaces a free generalist seen before a free specialist', () => {
  const resources = fleet(['oil', 'inspection'], ['oil']);
  const generalistFirst = { ...resources, technicians: [...resources.technicians].reverse() };
  expect(allocatePair(generalistFirst, 'oil', oil)).toEqual({ bayId: bay1, technicianId: b });
});
