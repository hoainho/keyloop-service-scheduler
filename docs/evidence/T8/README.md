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

The [SQL omission controls](sql/) killed all ten approved omissions at the intended assertion and passed the identical tests after restoration. These real PostgreSQL results are separate from the pending domain mutation score.

## PostgreSQL outage and SIGTERM

The [initial run](resilience-initial.txt) passed outage/recovery but both drains exceeded five seconds. The next test revision preserved the original timing and durable assertions and recorded the blocked statement age, HTTP status, shutdown step and returned appointment identity. With this revision the [unchanged T7 server](DRAIN-red.txt) returned 201 on release but waited on the HTTP close step until 5,013 ms. The lock was released at 63 ms, within the transaction's two-second SQL lock budget. The expiry control returned 503 when the database lock timed out before the old process deadline.

Closing connections that become idle after the final response and reserving 500 ms for process exit changes only the shutdown path. The process defaults to a 4,500 ms internal grace period. A positive integer `SHUTDOWN_GRACE_MS` can shorten it. Under a 750 ms grace, release returned 201 and exited 0 at 64 ms with one matching appointment, receipt and event. Expiry exited 1 at 769 ms with zero durable rows. Both processes exited and their application database sessions disappeared. Outage and recovery passed again. [Same test on the repaired server](DRAIN-green.txt)
