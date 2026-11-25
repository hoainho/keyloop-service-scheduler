# 0006 Reschedule and versioning

## Status

Accepted as design (Nho, `746e1e3dfe74b89bfd11414c97fd35739145ee57`). Implementation is T5; the duration versioning rule constrains the T2 schema.

## Context

A customer moves an appointment. If the move is a cancel followed by a create in separate transactions, a crash or a race can leave the customer with no slot or two. Services can also change length over time while old appointments must keep the duration they were booked with.

## Options

1. Cancel then create in separate transactions. Rejected: a transient zero-or-two-booking state is committed.
2. Event sourcing of appointment history. Rejected: much larger scope; a revision table gives the needed history.
3. Update the same appointment in place, atomically, with an expected version, keeping prior values in a revision table. **Chosen.**
4. Update a service type's minutes in place. Rejected: silently changes history; see the rule below.

## Decision

- **Reschedule** (`POST /appointments/:id/reschedule`, with `dealershipId`, `startAt`, `expectedVersion` and a required `Idempotency-Key`) cannot change service, customer, vehicle or dealership. One client, one transaction: reserve the operation-scoped key, lock the dealership, lock the scoped appointment (tenant then appointment, the same order as cancel), require `confirmed` and the expected version, compute the new pair excluding this appointment's old interval and the vehicle's own occupancy, write old values to `appointment_revisions`, update the same row and increment `version`, enqueue one `AppointmentRescheduled` event if that Should item is retained, store the response, commit.
- A cross-tenant target never allocates. Stale version or conflict is 409 with the original booking intact and fresh alternatives that exclude itself.
- **Cancel** is idempotent: returns the current record (200), keeps the first `cancelled_at`; rebooking creates a new ID. Past cancellation is allowed; reschedule requires a future start and a confirmed appointment.
- **Duration versioning.** The catalog has no mutable application API. A duration change creates a **new service-type UUID** (identity is the catalog version) with its skills added by an explicit migration; a referenced row's minutes are never updated. Appointments and revisions keep their original service ID and duration snapshot; a reschedule keeps the original duration. Foreign keys use `ON UPDATE RESTRICT`, so even direct SQL cannot edit it.

## Consequences

- Reschedule is one write path with one lock order; deadlocks between cancel and reschedule are avoided by that order.
- The old service ID stays valid until a separately approved retirement policy; there is no implicit upgrade.
- `version` plus revisions is history, not an audit log with external guarantees.
- The `AppointmentRescheduled` event is Should-tier and may be cut under ADR 0004.

## Where to verify

Named tests, not yet written (T5): `reschedule.test.ts` `COMMITTED-SINGLE-INTERVAL` (a separate autocommit connection samples through success and conflict and must never see zero or two confirmed intervals), version and key tests, `appointment-lifecycle.test.ts`; a 60 to 90 minute catalog version test where the old reschedule stays 60; T2 `duration.test.ts` for the `ON UPDATE RESTRICT` control.
