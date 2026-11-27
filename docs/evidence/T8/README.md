# T8 performance and resilience

The [inherited run](inherited.txt) passed 420 tests and full verification on released T7 `3592142`, official PostgreSQL 16.16 and default Ryuk. NanoBrain returned prior session context. Its scoped symbol and impact queries returned zero matches for `buildApp` and `src/app.ts`.

| Criterion | Required observation |
| --- | --- |
| LOCAL | Explicit local fixture, exact owner/project/service and loopback published port, zero redirects, verified native k6 |
| LOAD | 30 s warmup, 300 s at 20 GET/s and 5 booking/s, 50 VUs, 30 s stop, 19,200 slots and 100 subjects |
| LATENCY | Fixed negative threshold control, ordinary p95 below 300 ms, p99 below 750 ms, 5xx below 1%, no conflicts, throttles, dropped iterations or duplicate rows |
| RACE | 100 independent groups of ten, exactly one appointment and event per group |
| OUTAGE | Live 200, ready 503 within 1.5 s, three authenticated operations 503 within 5 s, durable agreement and recovery |
| DRAIN | SIGTERM at a PostgreSQL transaction barrier, closed admission, successful drain and grace-expiry rollback within 5 s, zero leaked clients/processes |
| DOMAIN | Full runtime domain scope, two workers, 85 break, weak fixture, interval endpoint kill, JSON/HTML and fail-closed missing, timeout and empty controls |
| SQL-MUT-01 through 10 | Each approved SQL or ordering omission fails its intended assertion and the restored identical assertion passes |
| MEDIA | Two live native macOS VHS recordings, full decode, at most 120 s and 8 MB each |
| DELIVERY | Verified local head, official CI, ADR0007 and AI log, private draft PR and independent review |


## Local load at 96f59d6

The 300-second ordinary phase returned 6,000 availability successes and 1,501 new bookings. HTTP latency was 21.44 ms at p95 and 25.82 ms at p99. There were zero 429s, 5xx responses, slot conflicts or dropped iterations. Including warmup, PostgreSQL held 1,651 appointments, receipts and confirmed events, with zero overlapping pairs. In a separate one-pair fixture, 100 rounds produced 100 bookings and 900 conflicts out of 1,000 requests. The fixtures ended with zero owned resources. [Raw ordinary metrics](healthy/ordinary.json) · [Contention metrics](healthy/race.json) · [Environment](healthy/ordinary-environment.json) · [Headroom](healthy/ordinary-headroom.json) · [Healthy transcript](LOAD-healthy.txt)

Removing technician qualifications caused 1,501 booking conflicts and zero successes. Both the 30-second and 300-second phases exited 99 with identical thresholds. The first run also found a reserved SQL alias in the reconciliation query. [Corrected negative](LOAD-red.txt) · [First attempt](LOAD-first-attempt.txt)

The [SQL omission controls](sql/) killed all ten approved omissions at the intended assertion and passed the identical tests after restoration. These ten PostgreSQL controls are counted separately from the [94.02% runtime-domain mutation score](#domain-mutation).

## PostgreSQL outage and SIGTERM

The [initial run](resilience-initial.txt) passed outage/recovery but both drains exceeded five seconds. The next test revision preserved the original timing and durable assertions and recorded the blocked statement age, HTTP status, shutdown step and returned appointment identity. With this revision the [unchanged T7 server](DRAIN-red.txt) returned 201 on release but waited on the HTTP close step until 5,013 ms. The lock was released at 63 ms, within the transaction's two-second SQL lock budget. The expiry control returned 503 when the database lock timed out before the old process deadline.

Closing connections that become idle after the final response and reserving 500 ms for process exit changes only the shutdown path. The process defaults to a 4,500 ms internal grace period. A positive integer `SHUTDOWN_GRACE_MS` can shorten it. Under a 750 ms grace, release returned 201 and exited 0 at 64 ms with one matching appointment, receipt and event. Expiry exited 1 at 769 ms with zero durable rows. Both processes exited and their application database sessions disappeared. Outage and recovery passed again. [Same test on the repaired server](DRAIN-green.txt)

## Domain mutation

The pinned StrykerJS 10.1.1 and Vitest 5.1.2 kit ran in two workers against both runtime domain files. The weak suite's genuine score was 2.56% and exited 1. The interval endpoint control returned a null allocation where the half-open interval required a resource pair. Restoring the operator passed the same assertion. [Weak suite](domain/weak.txt) · [Endpoint red](domain/endpoint-red.txt) · [Restored](domain/endpoint-green.txt)

The first full run reported a backwards loop increment as a timeout. The report gate refused it. A two-slot opening with a bounded observation of its closing time now kills the backwards walk with a finite-domain assertion. The final run killed 110 of 117 mutants (94.02%), with seven survivors, zero timeouts and zero uncovered mutants. [Rejected timeout](domain/rejected-timeout.txt) · [Full run](domain/full.txt) · [Survivors](domain/report.txt) · [JSON](domain/mutation.json) · [HTML](domain/mutation.html)

A child-lock OSV scan found five advisories in transitive minimatch and qs. The tool-specific overrides pin the verified patched versions. [OSV before](domain/osv-initial.txt) · [OSV after](domain/osv-green.txt) · [npm audit](domain/audit-green.txt). The report reader rejects missing coverage, invalid JSON, truncated HTML, an empty run and any timed-out mutant. [Guard red](domain/guards-red.txt) · [Guard green](domain/guards-green.txt). The original launcher refused to resolve the tool executable through the scratch directory's external dependency symlink. [Original full invocation](DOMAIN-full.txt)

## Native macOS recordings

| Live replay | Decoded H.264 | Reproduction |
| --- | --- | --- |
| [Local load](load.mp4) | 59.16 s, 230,712 bytes | [Tape](load.tape) · [Decode and digest](load-recorded.txt) |
| [Database outage and recovery](db-down.mp4) | 9.00 s, 58,041 bytes | [Tape](db-down.tape) · [Decode and digest](db-down-recorded.txt) |

With the [pinned VHS v0.12.1 kit](../../../tools/media/README.md), Node 22.22.3 and a built service, run the capture tool with the selected tape and a fresh output filename. Both tapes run [the live replay](../../../scripts/replay-quality.sh). The load recording provisions a fresh fixture and exercises the same arrival rates for 30 seconds. The 300-second measurements above were taken separately at `96f59d6`. The database replay runs the actual stop, HTTP, recovery and durable-state assertions. Each completion message requires a successful command. [First load recording timeout](load-media.txt) · [First database recording timeout](db-media.txt)

## SQL-MUT-07 teardown correction

At the original T8 head `b2c5288`, the omitted-lock child produced no JSON before its 75-second watchdog on [push attempt 1](https://github.com/hoainho/keyloop-service-scheduler/actions/runs/45796952906/attempts/1) and [PR attempt 1](https://github.com/hoainho/keyloop-service-scheduler/actions/runs/45798333105/job/139834674955). On [push attempt 2](https://github.com/hoainho/keyloop-service-scheduler/actions/runs/45796952906/attempts/2) the intended lock assertion failed, but the test used 71,742 ms and the child took 74.04 s. Its restored child took 2.58 s.

A [scratch-only probe](sql07-teardown/scratch-probe.patch) counted booking HTTP promises at fixture teardown. It observed 2 outstanding on the failing assertion before the repair and 0 after it. The local teardown took 70027 ms before and 1 ms after. The hosted original had no per-hook clock. [Before](sql07-teardown/trace-before.txt) · [After](sql07-teardown/trace-after.txt)

The test releases its advisory barrier, then waits for both started HTTP promises before the fixture closes Fastify. The original waiter failure still propagates, and the successful path still awaits and asserts the responses and durable database state. The uninstrumented focused case produced a JSON-backed [intended red in 3.79s](sql07-teardown/SQL-MUT-07-red.txt) and [restored green in 2.35s](sql07-teardown/SQL-MUT-07-green.txt). All ten SQL controls also passed. Production code, assertion selection and all three timing bounds are unchanged.
