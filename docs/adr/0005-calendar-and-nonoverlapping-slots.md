# 0005 IANA calendar, D-spaced non-overlapping slots and scarce-skill allocation

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. Nho's M2 allocation decision applies. T3 supplies property-test evidence.

## Context

Opening hours are local wall-clock times in a dealership's time zone; booking is elapsed time. Across a DST change these differ (a London day is 23 or 25 hours; Australia/Lord_Howe changes by 30 minutes). A fixed 24 hours or native `Date` arithmetic gives wrong slots twice a year. Separately, availability results must be usable choices, and the allocator must not waste scarce skills.

## Options

1. Native `Date`/`Intl` arithmetic. Rejected: no safe gap and fold handling.
2. Time zone logic inside the domain. Rejected: breaks the pure UTC domain boundary.
3. A port owned by the application with a real IANA adapter (Temporal API; polyfill on Node 22, exact package pinned in T3); the domain receives normalized UTC intervals, durations, skills and an explicit clock instant. **Chosen.**
4. Overlapping alternatives (any minute that fits). Rejected by the accepted contract: results must be pairwise non-overlapping.
5. A global optimizer or matching for technicians. Rejected: out of scope; see the limit below.

## Decision

**Calendar.** Each dealership has an IANA zone and weekly local opening intervals within one local day. `date=YYYY-MM-DD` is the local date; the local-day start and next start are computed in the zone, never as +24 hours. Ambiguous or nonexistent configured boundaries are rejected, not shifted. Durations are elapsed minutes. Responses return UTC start and end plus the zone, never offset-free wall time. `src/adapters/calendar/` holds the adapter; `src/domain/` has no Temporal or I/O.

**D-spaced slots.** For a service of D minutes, each opening interval offers starts `open + k*D` (integer `k >= 0`) with `start + D <= close`, not in the past, and a free bay and qualified technician. Results are de-duplicated and sorted, and every adjacent pair satisfies `previous.end <= next.start`. Completeness is relative to this grid, not every minute; POST still accepts any valid whole-minute start. GET without a vehicle ID is resource-only and advisory; booking, reschedule and their alternatives additionally exclude the known vehicle's occupancy.

**Allocation: least-flexible qualified technician.** Among fully free qualified technicians choose the one with the fewest distinct skills, then the lowest UUID; take the lowest-UUID free bay. This keeps multi-skill technicians available for scarcer requests.

- **Equal-skill tie fixture `EQUAL-SKILL-TIE`** (T3 `allocation.test.ts`): technicians with equal distinct-skill counts must resolve to the lowest UUID regardless of input order.
- **Scarce-skill fixture `SCARCE-SKILL-ORDER`** (unit and integration): lowest-UUID technician A has oil change and inspection, B has oil change only; two free bays, two distinct vehicles, one future start, oil 60 and inspection 30. Both request orders (oil then inspection, inspection then oil) must give two 201s with different technicians. A UUID-only mutant must fail it.

**Heuristic limit (no optimizer).** The choice is greedy per request and counts skills, not future demand, and it never reassigns an existing appointment. Example: A has {oil, inspection}, B has {oil, major}. Equal skill counts tie to the lowest UUID, A. If A takes an oil change and an inspection is requested at the same time, only A qualifies and is busy, so the request is 409 although giving the oil change to B would have fit both. This is a documented limit, not a defect to patch with a hidden optimizer.

## Consequences

- Correct DST behavior costs an adapter and a time-zone-aware test matrix; the domain stays fast and mutation-testable.
- Offered slots are fewer than every feasible minute; this was accepted to guarantee non-overlapping alternatives.
- Allocation can reject a booking a global matching would accept, as above.

## Where to verify

The [calendar and seeded property tests](../../test/unit/calendar.test.ts) exercise both London transitions, both 30-minute Lord Howe transitions, invalid opening boundaries and UTC round trips. The [allocation tests](../../test/unit/allocation.test.ts) exercise both arrival orders, catalog order and equal-skill ties. The [T4 real-listener test](../../test/integration/booking-allocation.test.ts) now exercises both request orders and checks the persisted technician IDs.

The [PostgreSQL reader](../../src/adapters/availability-postgres.ts) reads the scoped service, hours, skill catalog and confirmed occupancy on one client. A real writer changes hours and books the only qualified technician while the GET waits at the occupancy read. READ COMMITTED loses the first slot. REPEATABLE READ READ ONLY preserves the original offers and the next GET sees the committed schedule. [Snapshot comparison and live API evidence](../evidence/T3/README.md).
