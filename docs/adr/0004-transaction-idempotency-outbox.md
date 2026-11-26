# 0004 Transaction order, idempotency and outbox

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. T4 implements booking and the required outbox event.

## Context

Two clients can book the same slot at once, a response can be lost after commit, and a downstream system needs to learn about a booking exactly when it is durable. A count of 1 success and 9 conflicts alone does not prove locking or isolation.

## Options

1. Optimistic retries on exclusion violations only. Rejected as the primary path: unpredictable allocation and wasted work under contention; kept as the external-writer safety net.
2. In-memory idempotency cache. Rejected: lost on restart and wrong across replicas.
3. Publish events directly to a broker in the request. Rejected: dual write, and no broker is in scope.
4. One transaction per booking on one client: scoped key, tenant lock, authoritative reads, domain choice, inserts, commit; events written to an outbox table in the same transaction. **Chosen.**

## Decision

On one checked-out client, never transactional `pool.query`:

1. Validate, normalize and hash the request; establish the trusted tenant before any DB access; take bounded admission (6 global, 2 per dealership, 20 queued, FIFO per tenant; overflow 503 with `Retry-After`). Then `BEGIN ISOLATION LEVEL READ COMMITTED` explicitly, so a role default of `REPEATABLE READ` cannot change behavior.
2. Check that the requested dealership matches the trusted tenant and verify the scoped dealership exists before reserving or replaying `(dealership_id, subject_id, operation, key)`. A matching hash returns the original 201 body and Location before time or availability checks. A changed hash immediately returns 409 `idempotency_conflict` with `alternatives: []`. ADR 0006 applies the same key scope to an authorized reschedule and its stored 200. Failures are never retained as successes. Replay window 24 hours from the committed record, not extended by replay.
3. Lock the dealership `FOR NO KEY UPDATE` (so inserts of referencing rows still progress), then read catalog, ownership, vehicle, hours, skills and occupancy. The occupancy read is never before the lock.
4. Domain chooses resources (ADR 0005). Insert appointment, the required `AppointmentConfirmed` outbox row and the stored response; commit; then respond. Enqueue, never publish.
5. Retry the **whole** transaction only for external-writer `23P01` or deadlock `40P01`, at most 3 attempts inside the 4-second mutation phase. Lock timeout `55P03`, admission or connection failure, or an exhausted budget is 503. A genuine fresh no-capacity result is 409. Ordinary `READ COMMITTED` scheduling does not produce `40001`; an unexpected one is reported as 503.
6. Only a scheduling conflict triggers an alternatives search. Roll back first, then take a fresh read-only `REPEATABLE READ` snapshot for the same dealership and service version. Offer up to 3 non-overlapping alternatives over at most 7 local dates, excluding confirmed vehicle occupancy. An empty search returns 409 with `[]`. An unavailable snapshot or expired one-second search budget returns 503. The suggestions are advisory.

**Events.** `AppointmentConfirmed` (version 1) is **mandatory** and commits with the booking. `AppointmentCancelled` and `AppointmentRescheduled` are Should-tier (T5), atomic with their change, with one assertion per path. **Cut policy:** if the schedule slips, these two are the first Should item to cut, before their optional tests are authored; the consequence is that DMS lifecycle events for cancel and reschedule would be unsupported. The cut is recorded here, never silent, and never deletes an existing test.

T2 validates the stable appointment ID and event envelope. T4 serializes the canonical stored UUID into its Confirmed event. T5 must anchor events to real immutable revisions and add the immediate, update/delete-restricted composite `outbox_revision_fk` described in the [schema contract](../design/T2.md).

## Consequences

- The tenant lock lowers per-dealership write throughput on purpose; exclusions still guard direct writers.
- Pending outbox rows stay pending; with no publisher there is no delivery promise (`OUTBOX-CAPACITY` warning at 10,000 pending or oldest over 24 hours; never purge undelivered rows).
- Idempotency keys grow and need a bounded prune job (500-row batches, 2 s run, `SKIP LOCKED`); cleanup is not instantaneous or a legal-compliance claim.
- Admission limits protect readiness and other tenants; they do not add database throughput.

## Where to verify

Named tests, not yet written (T4): `booking-ordering.test.ts` `RC-AFTER-LOCK`, `LOCK-BEFORE-OCCUPANCY`, `NO-INTERNAL-EXCLUSION-RETRY`, `EXTERNAL-WRITER-RETRY`, `FK-KEY-SHARE-PROGRESS`; `idempotency.test.ts`; `idempotency-retention.test.ts` `IDEMPOTENCY-RETENTION`; `outbox.test.ts` `EVENT-IFF-COMMIT`; `contention.test.ts`. Mutations `SQL-MUT-06` to `SQL-MUT-09`. Today only the T0 readiness isolation (`test/integration/readiness.pg.test.ts`) exists.
