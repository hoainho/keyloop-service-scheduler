# Keyloop Service Scheduler

## Reviewer's 5-minute path

**What it is:** a backend REST service (Keyloop Scenario A) that books a vehicle service appointment when a bay and a qualified technician are free for the whole service duration. PostgreSQL persists the appointment and its confirmation event together.

**Available now.** The Fastify scaffold serves health and database readiness. The availability endpoint returns feasible service slots. The [schema and ERD](docs/design/T2.md) cover persisted appointments, resource exclusions and outbox events. Use the migration CLI below to initialize storage. Booking accepts a scoped idempotency key and returns a replayable confirmation. The appointment API supports scoped reads, cancellation and atomic rescheduling. Business routes require a verified tenant JWT. Run the [five-minute client walkthrough](docs/api/curl-examples.md) to exercise the API in a fresh fixture or open Swagger UI. Private management metrics are planned for T7.

**Run it** (Node 22.22.3, Docker, `make`):

```bash
make run
```

then `curl 127.0.0.1:3000/healthz` (always `{"status":"ok"}`) and `curl 127.0.0.1:3000/readyz` (`{"status":"ready"}` once PostgreSQL answers).

**Where things live:** product code in [`src/`](src/app.ts) (`src/domain/` computes availability and allocates resources), then tests in [`test/`](test/unit/health.test.ts) and [`test/integration/`](test/integration/readiness.pg.test.ts), then the [system design and rendered architecture](docs/system-design.md) and [ADRs 0001–0007](docs/adr/0002-layering-and-postgres-authority.md). Delivery-only verification tooling (static checks, diagram rendering, evidence capture, scanner wrappers) is in `tools/delivery/`; reviewers can skip it.

## Commands

| Goal                     | Command                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| Install exactly          | `npm ci`                                                                                           |
| Lint, format, types      | `npm run lint`, `npm run format:check`, `npm run typecheck`                                        |
| Tests                    | `npm test` (unit and real PostgreSQL integration), `npm run test:unit`, `npm run test:integration` |
| Build and start          | `npm run build`, `npm start` (`DATABASE_URL` required)                                             |
| Static checks            | `npm run check:bootstrap`, `npm run check:boundaries`                                              |
| Design docs and diagrams | `npm run docs:check -- T1`; `npm ci --prefix tools/delivery && npm run diagrams:render -- T1`      |
| Security (all blocking)  | `npm run security`                                                                                 |
| Everything               | `npm run verify`                                                                                   |
| Local database           | `make db-up`, `make db-down` (data volume is preserved)                                            |

Configuration: `DATABASE_URL` (required, `postgres://`), `HOST` (default `127.0.0.1`), `PORT` (default `3000`, `0` for an OS-assigned port), `LOG_LEVEL`. See `.env.example`; credentials in the repository are artificial.

## Process and evidence

Contributor and agent rules: [`AGENTS.md`](AGENTS.md). Per-criterion red/green evidence: [T0](docs/evidence/T0/README.md), [T1](docs/evidence/T1/README.md), [T2](docs/evidence/T2/README.md), [T3](docs/evidence/T3/README.md) and [T4](docs/evidence/T4/README.md). AI collaboration: [activity log](docs/ai-collaboration/log.md) and [T1 per-artifact provenance](docs/ai-collaboration/T1-provenance.md).

## Service availability

With the artificial demo catalog loaded, request oil-change availability for a dealership-local date. The server supplies the demo dealership context. Caller headers cannot select another dealership.

```sh
curl -sS 'http://127.0.0.1:3000/dealerships/d1000000-0000-0000-0000-000000000001/availability?serviceTypeId=51600000-0000-0000-0000-000000000060&date=2099-12-01'
```

The response contains `timeZone` and ordered `slots` with UTC `startAt` and `endAt`. Each slot has a free bay and a qualified technician for the full service. A closed day or fully occupied workshop returns 200 with an empty array. The GET is advisory and reserves nothing. [Watch the live fixture](docs/evidence/T3/availability.mp4) or [replay the tests](docs/evidence/T3/README.md).

## Book an appointment

With the disposable demo database migrated and seeded, submit the requested customer, vehicle, dealership, service and whole-minute start. The server supplies the synthetic subject and selects the resources.

```sh
curl -i 'http://127.0.0.1:3000/appointments' \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: demo-oil-1' \
  -d '{"dealershipId":"d1000000-0000-0000-0000-000000000001","customerId":"c1100000-0000-0000-0000-000000000011","vehicleId":"e1100000-0000-0000-0000-000000000011","serviceTypeId":"51600000-0000-0000-0000-000000000060","startAt":"2099-12-01T10:00:00Z"}'
```

A committed booking returns 201, an appointment ID and a Location. Within 24 hours an equivalent request with the same scoped key replays that response. A changed request under that key returns 409. Capacity or vehicle conflicts can include up to three advisory alternatives. The maintenance job runs at startup and hourly. With `DATABASE_URL` set, run `npm run maintenance:prune-idempotency` for an additional bounded batch. [Watch the ten-vehicle race](docs/evidence/T4/race.mp4)

## Read, cancel or reschedule an appointment

Follow the booking Location with GET to see the current status, version, resource IDs and interval. `GET /appointments` lists the fixture dealership’s appointments in start-time and ID order. Send an empty POST to the Location plus `/cancel` to release the resources. A repeated cancel returns the original cancellation timestamp.

To move a confirmed appointment, POST to the Location plus `/reschedule` with an `Idempotency-Key` and JSON fields `dealershipId`, `startAt` and `expectedVersion`. Use the version from GET. The move keeps the appointment ID, customer, vehicle and original service version. A successful replay returns the stored receipt even after another change. [Lifecycle recordings and tests](docs/evidence/T5/README.md)

## Health and readiness

- `GET /healthz`: `200 {"status":"ok"}` while HTTP is serving; never consults the database.
- `GET /readyz`: runs `SELECT 1` through a dedicated one-connection pool under a 500 ms end-to-end deadline; `200 {"status":"ready"}` or `503 {"status":"not_ready"}`. Concurrent probes share one query; results are not cached; the application pool being saturated cannot make a healthy database look unready.

## Security gates

Semgrep, npm audit, OSV and ESLint security all block in CI and in `npm run verify`; the exception list is empty by default. CodeQL is dormant until the repository is explicitly public. Details: [ADR 0001](docs/adr/0001-private-repo-security.md).

## AI Collaboration Narrative

The brief expects generative-AI collaboration under the applicant's direction and verification. This section is a skeleton that is filled from the real log in [`docs/ai-collaboration/log.md`](docs/ai-collaboration/log.md); it contains only verified activity.

- **T0 (scaffold, health, CI):** implemented by a dispatched AI worker (configured as OMP `@implement`/Devin; every recorded assistant turn was served by `anthropic/claude-sonnet-5-5`, see the log) test-first from an approved plan; every criterion has a captured red and a green run in [`docs/evidence/T0/`](docs/evidence/T0/README.md).
- **T1 (design, ADRs, diagrams and delivery checks):** one worker session served by **Anthropic `claude-sonnet-5-5` and OpenAI `gpt-6.1-sol`**; both made real changes. [GenAI in design](docs/evidence/T1/genai-in-design.md) records mistakes and the approved retrospective prose-check chronology; [artifact provenance](docs/ai-collaboration/T1-provenance.md) separates source authorship from generated evidence. T1 is design documentation, not a booking implementation; independent scoped reviews are pending.
- **T3 (advisory availability).** OpenAI Codex added the calendar, allocator, snapshot, GET and terminal demonstration. The concurrency control exposed a torn read and the mutation pilot identified a missing technician order in the tests. [T3 receipts](docs/evidence/T3/README.md)
- **T4 (booking).** OpenAI Codex integrated the real PostgreSQL write path. The concurrency controls distinguished mutex order, isolation, external constraint retries and busy-vehicle alternatives. [T4 receipts](docs/evidence/T4/README.md)
- **Later tasks:** to be added as they are completed, with the agent/model, intent, corrections and evidence for each.

## Database schema and demo data

See the [schema guide and ERD](docs/design/T2.md). With `DATABASE_URL` set, run `npm run db:up` to apply pending migrations. A successful command prints the resulting ledger.

For a disposable database provisioned by the harness, use its exact database name and the run ID from its ownership comment. The URL must use the literal loopback endpoint. These example environment variables refer to the current owned fixture.

```sh
npm run db:seed -- --disposable --expected-database "$DB_NAME" --owner-run "$KEYLOOP_TEST_RUN_ID"
npm run db:down -- --steps 1 --disposable --expected-database "$DB_NAME" --owner-run "$KEYLOOP_TEST_RUN_ID"
```

Seed accepts an empty catalog or the exact artificial demo. Down refuses business rows and preserves the migration ledger and extension. Run `npm run docs:check -- T2` to check the design links and ERD, or `npm run diagrams:render -- T2` to regenerate the PNG with the existing delivery renderer.
