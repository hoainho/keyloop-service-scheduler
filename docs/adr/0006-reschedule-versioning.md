# 0006 Reschedule and versioning

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. T5 implements reschedule and cancellation against the trusted dealership fixture.

## Context

A customer moves an appointment. If the move is a cancel followed by a create in separate transactions, a crash or a race can leave the customer with no slot or two. Services can also change length over time while old appointments must keep the duration they were booked with.

## Options

1. Cancel then create in separate transactions. Rejected: a transient zero-or-two-booking state is committed.
2. Event sourcing of appointment history. Rejected: much larger scope; a revision table gives the needed history.
3. Update the same appointment in place, atomically, with an expected version, keeping prior values in a revision table. **Chosen.**
4. Update a service type's minutes in place. Rejected: silently changes history; see the rule below.

## Decision

- **Scope and replay.** `POST /appointments/:id/reschedule` takes `dealershipId`, `startAt`, `expectedVersion` and a required `Idempotency-Key`. The service, customer, vehicle and dealership are fixed. Reject an explicit tenant mismatch with 403. On one client in a bounded `READ COMMITTED` transaction, verify the source appointment and target dealership in the authorized tenant before reserving or replaying the subject- and operation-scoped key (ADR 0004). Unknown and foreign objects both yield 404. A matching hash returns the stored 200 before checking the current version. A changed hash immediately returns 409 `idempotency_conflict` with `alternatives: []`.
- **New move.** Lock the dealership, then the scoped appointment, in the same order as cancel. Require confirmed status and the expected version. During allocation exclude only the source appointment's old interval. Every other confirmed interval remains busy, including those for this vehicle on another bay or technician. Retain the previously recorded revision, update the same row and increment its version. The appointment trigger records the resulting row on the same client before the writer inserts one `AppointmentRescheduled` event and stores the 200 receipt. All three changes commit together.
- **Scheduling conflict.** A stale version or unavailable slot rolls back all changes from this attempt. Only after rollback, search a fresh snapshot under ADR 0004 for alternatives, excluding only the source appointment from occupancy. Return 409 with the results (possibly empty), or 503 if the snapshot is unavailable or the one-second budget expires.
- **Cancel** is idempotent: returns the current record (200), keeps the first `cancelled_at`; rebooking creates a new ID. Past cancellation is allowed; reschedule requires a future start and a confirmed appointment.
- **Duration versioning.** The catalog has no mutable application API. Unused rows allow duration corrections. Changing an established duration creates a **new service-type UUID** (identity is the catalog version) with its skills added by an explicit migration; a referenced row's minutes are never updated. Appointments and revisions keep their original service ID and duration snapshot; a reschedule keeps the original duration. Foreign keys use `ON UPDATE RESTRICT`, so direct SQL cannot change a referenced service's minutes. See the [T2 schema](../design/T2.md).

## Consequences

- Reschedule is one write path with one lock order; deadlocks between cancel and reschedule are avoided by that order.
- The old service ID stays valid until a separately approved retirement policy; there is no implicit upgrade.
- `version` plus revisions is history, not an audit log with external guarantees.
- T5 retains both lifecycle events from ADR 0004. An immediate composite FK binds each event to its immutable appointment revision. The migration refuses historical events whose emitting state cannot be recovered.

## Where to verify

The separate observer in `COMMITTED-SINGLE-INTERVAL` reads through a successful move, an external exclusion conflict and a terminated writer. The lifecycle suite also covers same-key replay, distinct-key races, cancel/rebook, original service duration and both sides of the revision FK. [T5 commands, captures and recordings](../evidence/T5/README.md)
