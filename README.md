# Keyloop Service Scheduler

## Reviewer's 5-minute path

A dealership can promise a service time only when a bay and a qualified technician are both free for the entire job. This Scenario A REST backend confirms that promise in PostgreSQL and returns the appointment linking the customer, vehicle and assigned resources.

With Node 22.22.3, Docker Compose, curl and jq, run this from a fresh checkout. It builds the service, provisions a labelled local database, exercises the signed-in client and cleans up its fixture.

<!-- quickstart -->

```sh
npm ci && npm run build && node scripts/demo-observability.mjs --quickstart
```

Start with the [domain allocator](src/domain/) and [integration tests](test/integration/), then follow the [system design](docs/system-design.md) and [consistency decision](docs/adr/0004-transaction-idempotency-outbox.md). The HTTP scaffold includes health and readiness. A production identity provider is planned.

## Why Scenario A

An availability list can become stale while a customer chooses. The booking operation must still honor technician qualifications, bay availability and vehicle occupancy at commit time. That makes the difference between advising and confirming observable with two real clients. The client stub consists of authenticated curl examples, an HTTP request collection and Swagger UI.

## Run and test

For interactive development, initialize the local signing key with `node scripts/local-token.mjs init`, export its public half as `JWT_PUBLIC_KEY`, set issuer and audience, and start the database and service with `make run`. The local signer issues a five-minute synthetic dealership token. Keep the private key and bearer off screen. Follow the complete migration, seed, environment and token commands in the [local auth guide](docs/api/curl-examples.md#start-an-interactive-local-instance).

Run `npm ci` and `npm run build` for a clean build. `npm test` runs unit and real PostgreSQL tests. `npm run verify` adds lint, formatting, types, boundaries, security scans and smoke requests. The development database retains its volume after `make db-down`. Compose's default database binding is loopback. The quickstart uses a separate project and dynamic ports.

## API examples

Use [requests.http](requests.http) in order, with the local token in the client environment. The [executable curl walkthrough](scripts/demo.sh) checks the actual status and response at each step. These examples use the synthetic dealership and oil service in the seed.

| Operation                     | Request and result                                                                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Availability                  | `GET /dealerships/{dealer}/availability?date=2099-12-01&serviceTypeId={service}` returns feasible slots in the dealership's calendar.                                                              |
| Book                          | `POST /appointments` with a fresh `Idempotency-Key` and the JSON below returns 201 and the new appointment ID. On contention a 409 includes alternatives when available.                           |
| Replay                        | Repeat the same POST with the same key and payload to retrieve the original receipt. Changing the payload under that key is a conflict.                                                            |
| List and read                 | `GET /appointments` and `GET /appointments/{id}` read the caller's dealership. An unknown or foreign appointment yields 404.                                                                       |
| Reschedule                    | `POST /appointments/{id}/reschedule` with a new key and `{"dealershipId":"d1000000-0000-0000-0000-000000000001","expectedVersion":1,"startAt":"2099-12-01T12:00:00Z"}` atomically moves version 1. |
| Cancel                        | `POST /appointments/{id}/cancel` releases capacity and returns the cancelled state.                                                                                                                |
| Operational and client routes | `GET /healthz` probes the process. `GET /readyz` checks PostgreSQL. Open authenticated Swagger at `/docs/` or fetch `/docs/json`. Scrape `/metrics` on the separate management listener.           |

```json
{
  "dealershipId": "d1000000-0000-0000-0000-000000000001",
  "serviceTypeId": "51600000-0000-0000-0000-000000000060",
  "customerId": "c1100000-0000-0000-0000-000000000011",
  "vehicleId": "e1100000-0000-0000-0000-000000000011",
  "startAt": "2099-12-01T09:00:00Z"
}
```

## Architecture, consistency and assumptions

Fastify verifies the tenant and validates requests. Application ports separate the scheduling rules from PostgreSQL and HTTP. The calendar computes eligibility over half-open intervals, so an appointment may start exactly when another ends. Opening hours use the dealership's time zone. Storage records instants and tenant-scoped relationships. [System design and diagrams](docs/system-design.md) · [Schema and ERD](docs/design/T2.md)

The write path locks, rechecks and allocates before committing the appointment, receipt and outbox event in one transaction. PostgreSQL exclusions independently reject overlapping resource assignments. Admission bounds protect the connection pool; serialization can limit throughput at a busy dealership. A distributed lock would add another failure domain and still require durable constraints. Publishing to a broker inline would introduce a second commit boundary. The outbox leaves delivery to a future publisher. [Atomic write ADR](docs/adr/0004-transaction-idempotency-outbox.md)

| Decision                                                                                | Operational consequence                                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [Private repository security](docs/adr/0001-private-repo-security.md)                   | Open-source scanners block delivery.                                      |
| [Layering and PostgreSQL](docs/adr/0002-layering-and-postgres-authority.md)             | Tests exercise conflicts against the same database engine as the service. |
| [Tenant and privacy boundary](docs/adr/0003-tenant-and-privacy-boundary.md)             | The verified identity controls the dealership scope.                      |
| [Transactions, receipts and outbox](docs/adr/0004-transaction-idempotency-outbox.md)    | Retries recover a committed response.                                     |
| [Calendar and nonoverlapping slots](docs/adr/0005-calendar-and-nonoverlapping-slots.md) | The whole service must fit inside opening hours.                          |
| [Reschedule versioning](docs/adr/0006-reschedule-versioning.md)                         | A stale client cannot silently overwrite a newer change.                  |
| [Observability and capacity](docs/adr/0007-observability-and-capacity.md)               | Metrics, traces and bounded queues expose saturation and outcomes.        |

## Observability and measured quality

Use the [observability profile](observability/README.md) to follow a booking through its outbox enqueue in Jaeger, then inspect conflicts and pending events in Grafana. Readiness uses a separate max-one pool and a 500 ms deadline. The availability and latency objectives in ADR 0007 are **proposed SLOs**. The following numbers describe particular runs.

| Local evidence                                                                 | Measurement                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Ordinary load](docs/evidence/T8/README.md#local-load-at-96f59d6) at `96f59d6` | After warmup, 300 seconds at 20 availability reads and five booking arrivals per second produced 6,000 successful reads and 1,501 new bookings. HTTP p95 was 21.44 ms and p99 was 25.82 ms. No iterations dropped. |
| [Domain mutation](docs/evidence/T8/README.md#domain-mutation)                  | Stryker killed 110 of 117 mutants (94.02%) with seven survivors. The weak suite scored 2.56%. An interval-boundary control required an actual allocation assertion.                                                |
| [SQL omission controls](docs/evidence/T8/sql/)                                 | All ten intentional SQL or ordering omissions failed their intended assertions. The same assertions passed after restoration.                                                                                      |
| [Outage and shutdown](docs/evidence/T8/README.md)                              | Tests close admission during drain and check durable state after commit or rollback. Database loss affects readiness while liveness stays available.                                                               |

## Feature recordings

| Watch                                                      | What to inspect                                             |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| [Availability](docs/evidence/features/availability.mp4)    | An occupied technician moves the first feasible slot.       |
| [Booking](docs/evidence/features/booking.mp4)              | A 201 followed by a read of the committed appointment.      |
| [Race and 409](docs/evidence/features/race.mp4)            | Ten clients contend for one pair of resources.              |
| [Idempotency](docs/evidence/features/idempotency.mp4)      | A retry returns the same appointment ID and receipt.        |
| [Cancellation](docs/evidence/features/cancel.mp4)          | Cancelling releases the slot for a new booking.             |
| [Swagger](docs/evidence/features/swagger.webm)             | Try it out reads tenant-scoped appointments.                |
| [Observability](docs/evidence/features/observability.webm) | Compare the booking trace, enqueue span and conflict panel. |

## AI Collaboration Narrative

The applicant selected the scenario and owned the design and acceptance decisions. Agents implemented bounded slices with real failing assertions before production changes. The design history records both Anthropic and OpenAI authorship. The [decision and correction log](docs/ai-collaboration/log.md) and [artifact provenance](docs/ai-collaboration/T1-provenance.md) distinguish authoring from independent review.

In T0-AI-01 through T0-AI-06 alone there were **four confirmed defect rows** and **two scanner findings**. A TCP proxy sent duplicate protocol bytes after resuming; a real PostgreSQL connection caught the error. Later, the T7 counter callback caused a committed booking to return 500. A test forced the counter failure and required the client to receive the committed 201. [T0 ledger](docs/ai-collaboration/log.md) · [T7 evidence](docs/evidence/T7/README.md)

A deliberate red test specifies behavior. A design correction changes a proposal. A surviving mutant identifies missing detection. A registry timeout prevents a measurement. Those categories have different meanings. The seven survivors are tracked in the domain report; the original local Docker Hub outage and later preload proof have separate records. A whole-project count of accepted/rejected AI suggestions or independent review rounds is unavailable from the repository ledger. [Design corrections](docs/evidence/T1/genai-in-design.md) · [Preload evidence](docs/evidence/T9/real-preload-handoff.md)

## Future work and reproduction

Production identity federation, technician rota editing, a downstream publisher and a customer-facing UI are scope cuts. Validate publisher retries and deduplication before promising delivery. Measure the busiest dealership under production traffic before changing the lock policy. Use the [timed owner walkthrough](docs/video-script.md) to present the system.

For delivery reproduction, reviewers can skip diagram generation during the five-minute run. `npm run docs:check -- T1` checks the design and `npm run diagrams:render -- T1` regenerates diagrams. The [submission evidence](docs/evidence/T9/README.md) links the checked commands and recording provenance.
