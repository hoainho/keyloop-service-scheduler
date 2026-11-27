import { allocatePair, isFree, type ResourceSnapshot, type UtcInterval } from './allocation.js';

export interface AvailabilityRequest extends ResourceSnapshot {
  readonly serviceTypeId: string;
  readonly durationMinutes: number;
  readonly openings: readonly UtcInterval[];
  readonly nowNs: bigint;
  readonly vehicleBusy?: readonly UtcInterval[];
}

function normalizedOpenings(openings: readonly UtcInterval[]): UtcInterval[] {
  const ordered = [...openings].sort((a, b) => Number(a.startNs - b.startNs));
  const unique: UtcInterval[] = [];
  for (const current of ordered) {
    if (current.startNs >= current.endNs)
      throw new RangeError('Expected a positive opening interval');
    const previous = unique.at(-1);
    if (previous && previous.endNs > current.startNs) {
      if (previous.startNs === current.startNs && previous.endNs === current.endNs) continue;
      throw new RangeError('Distinct opening intervals overlap');
    }
    unique.push(current);
  }
  return unique;
}

export function availableSlots(request: AvailabilityRequest): UtcInterval[] {
  if (!Number.isSafeInteger(request.durationMinutes) || request.durationMinutes <= 0) {
    throw new RangeError('Expected a positive duration in whole minutes');
  }
  const durationNs = BigInt(request.durationMinutes) * 60_000_000_000n;
  const slots: UtcInterval[] = [];
  for (const open of normalizedOpenings(request.openings)) {
    for (let startNs = open.startNs; startNs + durationNs <= open.endNs; startNs += durationNs) {
      if (startNs < request.nowNs) continue;
      const slot = { startNs, endNs: startNs + durationNs };
      if (request.vehicleBusy && !isFree(request.vehicleBusy, slot)) continue;
      if (allocatePair(request, request.serviceTypeId, slot)) slots.push(slot);
    }
  }
  return slots;
}
