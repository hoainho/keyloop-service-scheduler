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

