# 0002 Layering and PostgreSQL authority

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. T0 enforces layering. Nho separately approved the concrete T2 schema and acceptance criteria at `45cbf2d4c1f45be2d205de3c81ce6c94c10b844c`.

## Context

Scheduling correctness is a cross-row invariant: one bay, one technician and one vehicle must never be double-booked, every link must stay inside one dealership, and an appointment must cover its service's whole duration. HTTP checks alone cannot stop a second process or a direct SQL writer.

## Options

1. Application-level locking and checks only. Rejected: fails against external writers and races across replicas.
2. A single combined bay+technician+vehicle exclusion. Rejected: it only forbids the identical triple, so the same bay with a different technician would pass.
3. Domain code that talks to `pg` directly. Rejected: pure logic then needs a database to test and cannot be mutation-tested cheaply.
4. Layered code with the database as final authority. **Chosen.**

## Decision

**Layering.** `adapters -> application -> domain`; `src/app.ts` composes and `buildApp()` never listens or connects. The domain imports no I/O, HTTP, `pg`, process or environment. The application owns ports and imports no concrete adapter. `npm run check:boundaries` checks resolved imports.

**PostgreSQL is the authority** (design, T2):

- Every tenant-owned row has `dealership_id NOT NULL`. Each entity exposes a composite unique `(dealership_id, id)`; appointments reference bay, technician, vehicle, customer and service type through composite foreign keys, and `(dealership_id, technician_id, service_type_id)` references the skill table. Vehicles expose `(dealership_id, id, customer_id)` so tenant and ownership are one link. Every required reference is `NOT NULL`, because a nullable composite key skips its check. Never join on UUID alone.
- Three independent immediate exclusion constraints, each `during WITH && WHERE status = 'confirmed'`: `appt_bay_no_overlap` (bay), `appt_technician_no_overlap` (technician), `appt_vehicle_no_overlap` (dealership and vehicle). They use half-open ranges, so back-to-back appointments are allowed and cancelled ones free the slot.
- **Full-duration invariant.** `duration_minutes NOT NULL`; `service_types` exposes `UNIQUE (dealership_id, id, minutes)`; `appt_service_duration_fk` ties the appointment's snapshot to that tuple (`ON UPDATE RESTRICT`); `appt_duration_exact_ck` requires `end_at = start_at + duration_minutes * interval '1 minute'`. The database, not HTTP arithmetic, guarantees a bay and technician are held for the whole service.
- `during` is a **generated stored** `tstzrange(start_at, end_at, '[)')`, so no writer can supply a range that disagrees with the instants. Named negative `DURING-DIRECT-WRITE`: inserting an explicit `during` must fail with SQLSTATE 428C9. A scratch probe on PostgreSQL 16.15 (alternate image) showed a generated stored column working under a GiST exclusion and rejecting a direct write; it is not the T2 schema ([probe](../evidence/T1/generated-during-probe.txt)).

Service durations are bounded to 1–1440 minutes. Once any appointment references the service, changing its minutes requires a new service UUID. A skills-only or unused service may be corrected. See the [T2 schema](../design/T2.md).

## Consequences

- Tests need a real PostgreSQL; constraint names are the test contract and each negative asserts the exact SQLSTATE and constraint, not any rejection.
- The per-dealership lock (ADR 0004) is an optimisation for deterministic allocation; the exclusions still hold if something bypasses it.
- A generated `during` couples the schema to PostgreSQL 16 behavior; the T2 gate must confirm it on the official image.
- T2 permits a correction to an unused service type. Once referenced, a duration change requires a new service-type UUID (ADR 0006).

## Where to verify

- Today: `npm run check:boundaries` (T0 evidence has its red and green captures).
- T2: `constraints.test.ts` `BAY-OVERLAP`, `TECH-OVERLAP`, `EXCLUSION-WAIT-COMMIT`, `EXCLUSION-WAIT-ROLLBACK`; `vehicle-constraints.test.ts` `VEHICLE-OVERLAP` (23P01, `appt_vehicle_no_overlap`); `duration.test.ts` `DURATION-SHORT` (23514), `DURATION-FORGED` (23503); `tenant-fks.test.ts` (23503, 23502); `DURING-DIRECT-WRITE`.
