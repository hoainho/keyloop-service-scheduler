# Keyloop Service Scheduler

## Reviewer's 5-minute path

**What it is:** a backend REST service (Keyloop Scenario A) that will book a vehicle service appointment only when a bay _and_ a qualified technician are free for the whole service duration, and will persist the booking in PostgreSQL.

**Status:** this is the T0 _runnable scaffold_: a Fastify shell with `/healthz` and a database-backed `/readyz`, real PostgreSQL tests and CI. The scheduling core, schema and booking API are upcoming tasks and are not implemented yet.

**Run it** (Node 22.22.3, Docker, `make`):

```bash
make run
```

then `curl 127.0.0.1:3000/healthz` (always `{"status":"ok"}`) and `curl 127.0.0.1:3000/readyz` (`{"status":"ready"}` once PostgreSQL answers).

**Where things live:** product code in [`src/`](src/app.ts) (`src/domain/` will hold pure scheduling logic), then tests in [`test/`](test/unit/health.test.ts) and [`test/integration/`](test/integration/readiness.pg.test.ts), then the [system design and rendered architecture](docs/system-design.md) and [ADRs 0001–0007](docs/adr/0002-layering-and-postgres-authority.md). Delivery-only verification tooling (static checks, diagram rendering, evidence capture, scanner wrappers) is in `tools/delivery/`; reviewers can skip it.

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

Contributor and agent rules: [`AGENTS.md`](AGENTS.md). Per-criterion red/green evidence: [T0](docs/evidence/T0/README.md) and [T1](docs/evidence/T1/README.md). AI collaboration: [activity log](docs/ai-collaboration/log.md) and [T1 per-artifact provenance](docs/ai-collaboration/T1-provenance.md).

## Health and readiness

- `GET /healthz`: `200 {"status":"ok"}` while HTTP is serving; never consults the database.
- `GET /readyz`: runs `SELECT 1` through a dedicated one-connection pool under a 500 ms end-to-end deadline; `200 {"status":"ready"}` or `503 {"status":"not_ready"}`. Concurrent probes share one query; results are not cached; the application pool being saturated cannot make a healthy database look unready.

## Security gates

Semgrep, npm audit, OSV and ESLint security all block in CI and in `npm run verify`; the exception list is empty by default. CodeQL is dormant until the repository is explicitly public. Details: [ADR 0001](docs/adr/0001-private-repo-security.md).

## AI Collaboration Narrative

The brief expects generative-AI collaboration under the applicant's direction and verification. This section is a skeleton that is filled from the real log in [`docs/ai-collaboration/log.md`](docs/ai-collaboration/log.md); it contains only verified activity.

- **T0 (scaffold, health, CI):** implemented by a dispatched AI worker (configured as OMP `@implement`/Devin; every recorded assistant turn was served by `anthropic/claude-sonnet-5-5`, see the log) test-first from an approved plan; every criterion has a captured red and a green run in [`docs/evidence/T0/`](docs/evidence/T0/README.md).
- **T1 (design, ADRs, diagrams and delivery checks):** one worker session served by **Anthropic `claude-sonnet-5-5` and OpenAI `gpt-6.1-sol`**; both made real changes. [GenAI in design](docs/evidence/T1/genai-in-design.md) records mistakes and the approved retrospective prose-check chronology; [artifact provenance](docs/ai-collaboration/T1-provenance.md) separates source authorship from generated evidence. T1 is design documentation, not a booking implementation; independent scoped reviews are pending.
- **Later tasks:** to be added as they are completed, with the agent/model, intent, corrections and evidence for each.
