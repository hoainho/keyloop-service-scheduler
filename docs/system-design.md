# System design: Keyloop Scenario A service scheduler

## 1. Status and how to read this

**Implementation status.** The Fastify service exposes health and database readiness. T2 provides the PostgreSQL schema, standalone migrations and artificial demo seed. T3 serves advisory availability from a read-only repeatable-read snapshot. A Temporal adapter resolves local hours and the UTC domain checks capacity across each whole slot. T4–T6 added transactional booking, lifecycle operations and tenant authentication. T7 exercised the private metrics listener, RED histograms and linked HTTP/booking/enqueue/pg traces. [T3 verification](evidence/T3/README.md). Each decision below names its owning ADR and verification task.

The upstream architecture was approved by Nho at commit `746e1e3dfe74b89bfd11414c97fd35739145ee57` after an independent semantic review (30 review IDs, all closed at design level on that commit). ADRs 0002–0007 are proposed in this T1 review. T0 itself is a provisional green base in independent review.

Trace a decision quickly: [section 15](#15-decision-index) maps each principal decision to an ADR, the task that proves it and the check to run.

## 2. Business problem and Scenario A scope

A dealership workshop sells fixed-duration services (oil change, inspection, major service). Every appointment needs **a free bay and a qualified technician for the entire duration**, for one specific vehicle, at one dealership, at the customer's desired time. Double-booking a bay or a technician, or booking a vehicle in two places at once, is the failure the system exists to prevent.

The brief's three protected core requirements:

1. Request a specific vehicle, service type, dealership and desired time.
2. Check a bay AND a qualified technician for the whole service duration before confirming.
3. Persist the customer, vehicle, technician and bay association.

In scope as design: availability search, atomic booking, cancel, atomic reschedule, tenant-scoped local token stub, rate limits, durable `AppointmentConfirmed` outbox row, observability, measured quality gates. Out of scope: customer UI, payments, real customer data, production IAM, technician rota editor, holidays and leave, a message broker or outbox publisher, a real dealer management system (DMS) connector, production deployment.

## 3. Why REST over persistent PostgreSQL

| Choice                                 | Why                                                                                                                                                                      | Rejected alternative                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| REST/JSON over HTTP                    | The brief asks for a backend a client stub (cURL, OpenAPI, HTTP examples) can drive; status codes map directly to business outcomes (201, 409, 422, 503).                | GraphQL or RPC: more surface for no scheduling benefit; no UI exists to justify a flexible query language.                                       |
| Persistent PostgreSQL 16, raw SQL (pg) | Scheduling correctness is a cross-row invariant. Range exclusion constraints and composite foreign keys enforce it for every writer, including ones that bypass the API. | In-memory store or cache as authority: lost on restart, wrong across replicas. SQLite: no GiST exclusion. ORM: hides transaction and lock order. |

## 4. Architecture diagrams

The [scheduler schema and ERD](design/T2.md) document the tenant references, resource exclusions and outbox storage.

Mermaid sources live in [`docs/diagrams/`](diagrams/); PNGs are rendered by the pinned Mermaid CLI (`npm run diagrams:render -- T1`) and committed. Mermaid's native `C4Context` renderer overlapped labels in a local trial, so the C4 views use `flowchart` with C4 conventions (person, system, container, external). The diagrams are checked by rendering, not by eye alone.

### 4.1 C4 level 1: system context

![C4 context](diagrams/context.png)

Source: [`context.mmd`](diagrams/context.mmd)

### 4.2 C4 level 2: containers

![C4 containers](diagrams/container.png)

Source: [`container.mmd`](diagrams/container.mmd)

### 4.3 Booking sequence

![Booking sequence](diagrams/booking-sequence.png)

Source: [`booking-sequence.mmd`](diagrams/booking-sequence.mmd)

## 5. Component roles

| Component                        | Role                                                                                                                | Owning ADR | Present today                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------- |
| Adapters (`src/adapters/`)       | HTTP routes, input validation, trusted tenant, error mapping, `pg`, IANA calendar, telemetry. All I/O lives here.   | 0002       | `http/health.ts`, `postgres.ts` (T0)     |
| Application (`src/application/`) | Use cases, ports, admission, transaction order, idempotency, outbox enqueue. Imports no concrete adapter.           | 0002, 0004 | `ports/readiness.ts` (T0)                |
| Domain (`src/domain/`)           | Pure slot-grid and allocation logic over normalized UTC intervals, durations, skills and an explicit clock instant. | 0002, 0005 | empty by design; no placeholder logic    |
| `app.ts` / `server.ts`           | `buildApp()` composes and never listens or connects; `server.ts` owns lifecycle and bounded shutdown.               | 0002       | yes (T0)                                 |
| PostgreSQL 16                    | Final authority for tenant links, overlap exclusion, duration, idempotency keys and outbox rows.                    | 0002, 0003 | T0 readiness; T2 schema, runner and seed |
| Management listener (`:9090`)    | Unauthenticated metrics on an opt-in private listener.                                                              | 0007       | T7 management adapter                    |

Dependency direction is `adapters -> application -> domain`; `npm run check:boundaries` verifies resolved imports and the domain imports nothing with I/O.

## 6. Data flow

1. **Availability (advisory, never a reservation).** A trusted tenant, a service type and a local date go in. The application reads catalog, hours, skills and occupancy in one read-only `REPEATABLE READ` snapshot; the domain returns D-spaced starts that each have a free qualified pair. Results are pairwise non-overlapping.
2. **Booking.** Validate and hash the request, establish the trusted tenant, take bounded admission and begin `READ COMMITTED` on one client. Verify the scoped dealership before reserving or replaying the subject- and operation-scoped idempotency key. A matching hash replays the stored 201. For a new key, lock the dealership, read occupancy, allocate resources and commit the appointment, required `AppointmentConfirmed` outbox row and stored response together (ADR 0004).
3. **Conflict.** A changed hash immediately returns 409 `idempotency_conflict` with `alternatives: []`. Only a scheduling conflict triggers an alternatives lookup. After rollback, a fresh read-only snapshot yields up to 3 advisory alternatives over at most 7 local dates. A completed empty search returns 409 with `[]`. An unavailable snapshot or expired one-second search budget yields 503.
4. **Reschedule and cancel.** Before replay, verify the source appointment and target dealership in the authorized tenant. A matching reschedule key and hash return the stored 200 before the stale-version check. For a new key, lock tenant then appointment, check the version, record the revision and move the appointment in place. For the move and any alternatives, exclude only the source appointment. All other confirmed intervals for the vehicle still block the slot. Cancellation uses the same lock order (ADR 0006).
5. **Telemetry.** Structured logs always; opt-in OTLP traces and Prometheus metrics. A telemetry failure never blocks a booking. Details: ADR 0007.

## 7. Justified technologies

| Technology                                    | Justification                                                                                        | Alternative not chosen       |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------- |
| Node 22.22.3, strict TypeScript, ESM/NodeNext | Task-mandated runtime; strict types protect layer boundaries; exact runtime and lockfile.            | Another language             |
| Fastify 5                                     | Factory and `inject` test seam, route schemas, built-in Pino; Node 22 is supported.                  | Express                      |
| PostgreSQL 16 + `pg`                          | GiST exclusions, composite FKs, explicit transactions; tests use a real database, not simulated SQL. | ORM, SQLite                  |
| Vitest, Testcontainers, fast-check            | Fast domain tests, real database and HTTP races, property tests for interval invariants.             | All-mock tests               |
| IANA calendar via a port (Temporal)           | Correct DST gaps and folds including half-hour transitions; the domain stays UTC-only (ADR 0005).    | Native `Date` arithmetic     |
| Pino, OpenTelemetry, prom-client              | Structured logs always; traces and RED metrics opt-in; low-cardinality labels (ADR 0007).            | Mandatory external telemetry |
| Mermaid CLI                                   | Diagrams as reviewable text, rendered and checked in CI.                                             | Hand-drawn images            |

## 8. Non-functional requirements and SLO candidates

These are **proposals, not measurements.** No SLO below has been measured on running code; hosted CI is not a stable latency benchmark. T7 measured synthetic request counts and latency histogram inputs. T8 owns sustained-load results.

| NFR               | Candidate target                                                                                                                                                                           | Measurement today                                          | Planned evidence                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | --------------------------------------- |
| Correctness       | Zero double-booked bay, technician or vehicle across processes                                                                                                                             | T2 SQL exclusion and competing-transaction tests           | T2 SQL, T4 HTTP races                   |
| Availability SLI  | 99.9% successful eligible requests over 30 days. Dependency 5xx and rate-limited legitimate requests count as failures; invalid-auth and expected business 409 are outside the denominator | T7 fixture: 59/60 eligible successes                       | 30-day production observation           |
| Latency           | Ordinary routes p95 < 300 ms, p99 < 750 ms; fresh-alternative searches in their own bucket                                                                                                 | none                                                       | T8 local k6 run, local environment only |
| Readiness         | `/readyz` answers within 500 ms end to end, independent of application pool saturation                                                                                                     | Exact 500 ms on fake clock. Stalled DB asserts ≤ 1,500 ms. | T0 evidence                             |
| Request budget    | 5 s total: mutation phase at most 4 s, alternatives at most 1 s, lock timeout at most 2 s, at most 3 attempts                                                                              | none                                                       | T4, T8                                  |
| Overload          | Bounded admission 6 global, 2 per dealership, 20 queued; overflow is 503 with `Retry-After`                                                                                                | none                                                       | T4 contention test                      |
| Graceful shutdown | Stop admission, drain or roll back within 5 s                                                                                                                                              | T0 covers the shell shutdown only                          | T8                                      |

Conflict rate is slot-unavailable new attempts over all new attempts, excluding idempotent replays; a demo race with 90% 409 is expected workload behavior, not a production alert.

## 9. Capacity assumptions and arithmetic

Assumptions, not measurements:

- 10 dealerships, each `min(8 bays, 8 fully qualified technicians)`, 8 open hours, 60-minute services.
- Two attempts per completed booking (one retry or one conflict).

| Quantity                          | Arithmetic                                                       | Result                                                               |
| --------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| Appointments per day, upper bound | 10 x 8 x 8                                                       | 640 (before skills and fragmentation)                                |
| Attempts per day                  | 640 x 2                                                          | 1,280                                                                |
| Average attempt rate              | 1,280 / 28,800 s (8 h)                                           | about 0.044 per second                                               |
| Burst at 100x                     | 0.044 x 100                                                      | about 4.4 per second                                                 |
| One-dealership write bound        | 1 / 25 ms serialized section (hypothetical)                      | about 40 writes per second, before overhead; not measured throughput |
| Database connections              | 2 replicas x (10 application + 1 readiness)                      | 22 of a hypothetical 50, leaving 28 for migration and inspection     |
| Storage                           | 640 x 365 x 2 KiB (assumed row, index, outbox, revision average) | about 456 MiB per year before WAL and backups; measure real sizes    |

Admission limits do not raise database throughput; they protect readiness and other tenants. The per-dealership lock deliberately caps one tenant's write rate; optimize only after measurement.

## 10. Consistency and failure modes

PostgreSQL is the single source of truth; no cache is booking authority. Writes run at `READ COMMITTED` after the tenant lock; availability reads use read-only `REPEATABLE READ` (ADR 0004).

| Failure                                   | Required response                                                                                          | Proof owner |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------- |
| DB down or timeout                        | `/healthz` 200, `/readyz` 503 within bound, dependent API 503; no partial appointment, key or event        | T0, T4, T8  |
| Two writers or an external SQL writer     | Tenant lock plus independent exclusions; fresh retry within budget; 409 only after a real no-capacity scan | T2, T4      |
| Lost response after commit                | Authorized same-key/hash replay returns the stored response without a second allocation or event           | T4          |
| Reschedule race, cancel, version mismatch | One committed version wins; loser 409 with the original booking intact                                     | T5          |
| Invalid token, tenant probing, overload   | 401 invalid token, 403 explicit tenant mismatch, 404 foreign object, 429 with `Retry-After`; no PII        | T6          |
| Exporter down, outbox backlog             | Booking unaffected; outbox stays pending; no fictitious publish                                            | T7          |
| SIGTERM during a transaction              | Stop admission; commit accepted work or roll back before exit                                              | T8          |
| Pool, lock or admission exhaustion        | Isolated readiness, bounded 503 with `Retry-After`; never an invented 409                                  | T0-06, T4   |
| Idempotency or outbox growth              | 24-hour replay window with prune and alerts; never delete undelivered rows to fake health                  | T4, T7      |
| Migration failure                         | Roll back the current migration, stop; refuse down with business data                                      | T2          |
| Scanner or advisory service unavailable   | CI fails with the exact cause, never a clean scan                                                          | T0          |

HTTP error contract: RFC 7807 compatible `application/problem+json` (successor RFC 9457): 400 malformed, 401 token, 403 tenant mismatch, 404 absent or foreign, 409 `vehicle_conflict` / `slot_unavailable` / `idempotency_conflict` / stale version, 422 ownership/hours/past/lifecycle, 429, 503, sanitized 500.

## 11. Tenancy, PII and UK/EU data minimisation

The **dealership is the data tenant**. Customers and vehicles are tenant-owned records even when the same real person or VIN appears at another dealership; there is no cross-dealership identity.

- **Tenant scope.** Every tenant-owned row carries a non-null `dealership_id`; links use composite foreign keys, never UUID alone; every use case and repository call takes the trusted dealership. Isolation is enforced twice: application predicates and database constraints. Tenant comes from the verified token (T6), never a caller header. Details: ADR 0003.
- **Minimisation.** Artificial names and reference labels only. No address, contact details, full real VIN, free-text service notes or payment data. Pseudonymous IDs, times and trace links may still be personal data under UK/EU rules and are handled as such.
- **Logs and telemetry.** No customer data, token, key, body or SQL parameter values. Metrics use route templates and bounded outcomes only.
- **Retention proposals** (for owner review, not a legal claim): 24 hours idempotency replay, 7 days local telemetry, 30 days evidence. Demo data is disposable.

## 12. Business assumptions

1. Each dealership has an IANA time zone and weekly local opening intervals within one local day (seed: Europe/London Mon-Fri 09:00-17:00). No overnight shifts, holidays or technician leave; technicians share dealership hours.
2. Service durations are whole elapsed minutes (artificial: oil change 60, inspection 30, major service 120). All bays support all services. A technician is eligible only with the service-type skill at the same dealership. No setup buffers or split services.
3. Instants are stored as `timestamptz` and serialized as UTC RFC 3339. A booking start needs an explicit offset or `Z` and a whole minute; the offset identifies an instant, not the dealership zone. Duration is elapsed time, including across a DST change.
4. A date query means the dealership's local date. Day boundaries come from the IANA zone, never a fixed 24 hours; ambiguous or nonexistent configured opening times are rejected, not shifted (ADR 0005).
5. Availability offers D-spaced starts anchored at opening (`open + k*D`), so offered slots never overlap each other; any valid whole-minute start can still be booked.
6. States are `confirmed` and `cancelled`; a duration change creates a new service-type identity (ADR 0006).

## 13. Scale and DMS evolution

- **Today's shape.** Stateless API replicas share one PostgreSQL. Indexes on dealership and time and on resource ranges; bounded single-date reads; batch occupancy reads, no N+1 per grid start.
- **Contention.** A per-dealership lock limits writes at one site. If measurement shows a need: resource-level locking with retries. Do not partition away global resource constraints or promise linear scale.
- **In-memory rate limiter** is per process, not a multi-replica quota.
- **DMS.** The outbox is the seam: durable `AppointmentConfirmed` rows commit with the booking. A publisher and a DMS connector are future adapters behind a port; they are not built and no delivery is promised. Pending rows stay pending, and the system never purges undelivered rows to look healthy.

## 14. Scope tiers and approved cut order

| Tier   | Scope                                                                                                                                                                                                      | Cut policy                                                                   |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Must   | Protected core, real PostgreSQL collision and tenant invariants, reschedule, security, design, observability, load, mutation, deterministic tests and required submission evidence; `AppointmentConfirmed` | Never traded for extras                                                      |
| Should | T5 `AppointmentCancelled` / `AppointmentRescheduled` events with one assertion per path                                                                                                                    | First Should cut if late, recorded in ADR 0004; never weaken or delete tests |
| Could  | Extra dashboard drill-downs, decorative media transitions, extra fixture catalogs, exploratory second-host runs                                                                                            | Cut first when late                                                          |

Approved order if time runs out: **Could, then the Should lifecycle events, then extra media.** Core correctness, tests, this design and the README narrative are protected. No cut has been executed.

## 15. Decision index

| Decision                                                                 | ADR                                                   | Proved by (task and check)                                            |
| ------------------------------------------------------------------------ | ----------------------------------------------------- | --------------------------------------------------------------------- |
| Security gates for a private repository                                  | [0001](adr/0001-private-repo-security.md)             | T0: `npm run security`, `npm run check:bootstrap`                     |
| Layering; PostgreSQL authority; tenant, vehicle and duration constraints | [0002](adr/0002-layering-and-postgres-authority.md)   | T0: `npm run check:boundaries`; T2: named SQL tests                   |
| Tenant and privacy boundary                                              | [0003](adr/0003-tenant-and-privacy-boundary.md)       | T2 `tenant-fks`; T6 `tenant-auth`, `log-redaction`                    |
| Transaction order, idempotency, outbox                                   | [0004](adr/0004-transaction-idempotency-outbox.md)    | T4 `booking-ordering`, `idempotency`, `outbox` tests                  |
| IANA calendar, D-spaced slots, scarce-skill allocation                   | [0005](adr/0005-calendar-and-nonoverlapping-slots.md) | T3 `calendar`, `allocation` (`EQUAL-SKILL-TIE`, `SCARCE-SKILL-ORDER`) |
| Reschedule and versioning                                                | [0006](adr/0006-reschedule-versioning.md)             | T5 `reschedule` (`COMMITTED-SINGLE-INTERVAL`)                         |
| Observability and capacity                                               | [0007](adr/0007-observability-and-capacity.md)        | T0 readiness tests; T7, T8                                            |

## 16. Evidence limits and GenAI in design

- A tooling spike ran in private scratch: Node 22.22.3 OpenTelemetry HTTP and `pg` spans shared one trace, and Mermaid rendered a valid diagram and rejected an invalid one locally. It did **not** prove hosted CI, Fastify tracing, NodeNext tracing, the official PostgreSQL image locally, VHS video or CloakBrowser (a key was required). The attributed report is in commit `746e1e3`: `git show 746e1e3:docs/evidence/T0/tooling-spike-report.md`.
- Local Docker could not pull the official image; local runs used a labelled alternate PostgreSQL 16.15 image with Ryuk off. Hosted CI with the official digest image and default Ryuk is the authority.
- Later UI captures, if any, use the pinned Playwright Chromium fallback.
- How AI was used to produce this design, what independent review corrected and which checks ran: [GenAI in design](evidence/T1/genai-in-design.md) and the [T1 evidence index](evidence/T1/README.md).
