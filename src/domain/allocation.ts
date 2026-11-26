/** Half-open interval in UTC epoch nanoseconds. */
export interface UtcInterval {
  readonly startNs: bigint;
  readonly endNs: bigint;
}

interface Resource {
  /** Canonical lower-case UUID as returned by PostgreSQL. */
  readonly id: string;
  readonly busy: readonly UtcInterval[];
}

interface Technician extends Resource {
  readonly serviceTypeIds: readonly string[];
}

/** One dealership's resources and their confirmed occupancy. */
export interface ResourceSnapshot {
  readonly bays: readonly Resource[];
  readonly technicians: readonly Technician[];
}

interface ResourcePair {
  readonly bayId: string;
  readonly technicianId: string;
}

export function isFree(busy: readonly UtcInterval[], slot: UtcInterval): boolean {
  return !busy.some((block) => block.startNs < slot.endNs && slot.startNs < block.endNs);
}

/** Select resources for the whole requested interval, independent of the offer grid. */
export function allocatePair(
  resources: ResourceSnapshot,
  serviceTypeId: string,
  slot: UtcInterval,
): ResourcePair | null {
  if (slot.startNs >= slot.endNs) throw new RangeError('Expected a positive allocation interval');

  let bay: Resource | undefined;
  for (const candidate of resources.bays) {
    if ((!bay || candidate.id < bay.id) && isFree(candidate.busy, slot)) bay = candidate;
  }
  if (!bay) return null;

  let technician: Technician | undefined;
  let fewestSkills = Infinity;
  for (const candidate of resources.technicians) {
    if (!candidate.serviceTypeIds.includes(serviceTypeId) || !isFree(candidate.busy, slot))
      continue;
    const skills = new Set(candidate.serviceTypeIds).size;
    if (
      !technician ||
      skills < fewestSkills ||
      (skills === fewestSkills && candidate.id < technician.id)
    ) {
      technician = candidate;
      fewestSkills = skills;
    }
  }
  return technician ? { bayId: bay.id, technicianId: technician.id } : null;
}
