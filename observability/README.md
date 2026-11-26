# Scheduler observability

Run `npm ci && npm run build` with Node 22.22.3. For native execution, set the usual database and verifier environment, set `METRICS_PORT=9090`, and start with `npm start`. The tenant API uses the configured API port. The separate management listener serves unauthenticated `GET /metrics` on loopback. Omit `METRICS_PORT` to disable it. Set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to an OTLP/HTTP traces URL to enable the ESM preload. Missing telemetry services leave the scheduler and liveness probe operational.

## Local playback

`node scripts/demo-observability.mjs` starts a uniquely labelled Compose project with the `observability` profile, migrates and seeds its synthetic database, sends real HTTP traffic, prints the live trace and dashboard URLs, and removes its resources. Use `--record` for a 90-second window in which to record T9 playback. Use `--capture --grafana-only` to refresh the conflict-rate dashboard while preserving the original trace and metrics screenshots. Use `--capture` for all three T7 screenshots with the pinned optional browser kit:

```sh
npm install --prefix .tools/browser --save-exact playwright@1.56.1
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/browser/browsers"
.tools/browser/node_modules/.bin/playwright install chromium
node scripts/demo-observability.mjs --capture
```

The replay picks ephemeral loopback host ports. The profile defaults below apply when running Compose directly with a provisioned synthetic database and `JWT_PUBLIC_KEY`. The scheduler mounts the built JS, package manifest and installed dependencies read-only. It has no startup dependency on the telemetry services.

| Service    | Inside the project network                         | Default host publication         |
| ---------- | -------------------------------------------------- | -------------------------------- |
| Scheduler  | scheduler:3000                                     | 127.0.0.1:3000                   |
| Management | scheduler:9090                                     | 127.0.0.1:9090                   |
| Prometheus | prometheus:9090                                    | 127.0.0.1:9091                   |
| Jaeger     | jaeger:4318 for OTLP/HTTP, jaeger:16686 for the UI | 127.0.0.1:16686 for the UI       |
| Grafana    | grafana:3000                                       | 127.0.0.1:3001, anonymous Viewer |

The Compose file pins the Node, Prometheus, Jaeger and Grafana image indexes. The emitted service identity is `keyloop-scheduler`; Prometheus scrapes the `scheduler` job every five seconds. This profile uses disposable local storage.

## Interpreting the signals

- Pino attaches a request ID to completion records. The service accepts a 36-character UUIDv4, normalizes it to lowercase and generates a fresh UUID for other input. Problem responses and committed event rows use the same ID. Completion records include the route template and status. The OTLP exporter drops HTTP/SQL attributes and exception events.
- RED counts completed HTTP responses by route template and status class. The histogram includes a 300 ms boundary and supports both latency quantiles. The business error alert uses all completed appointment and dealership requests, including denials and conflicts. In the recorded walkthrough that denominator was 43 with zero 5xx.
- The proposed 30-day availability target is 99.9%. Divide the increase in `keyloop_eligible_requests_total{outcome="success"}` by the increase across both outcomes. Successful business responses enter the numerator. Business 5xx and authenticated 429 responses enter the failure count. Probes, anonymous throttling, expected conflicts and client errors are excluded. Playback observed eight eligible successes. The limiter control observed 59 successes and one eligible failure. A window with no eligible traffic has no ratio.
- Creation increments after a new commit. A replay remains HTTP 201 and contributes to RED without incrementing creation. The conflict counter measures HTTP 409 responses to booking creation. The Grafana stat divides its one-minute rate by the one-minute rate of all completed POST /appointments responses. A replay and every completed failure each count once in the denominator. GET /appointments and lifecycle POST routes are excluded. With zero booking traffic the query returns no sample and the panel displays no data. The live walkthrough showed one conflict among three booking POST responses, or 33.3%. The pool histogram measures successful write-transaction checkout time, including queueing.
- Each management scrape samples the dedicated readiness probe and reads the durable backlog in a bounded transaction. Concurrent scrapes share that work. Unavailable database samples return HTTP 503; target `up` covers collection failures. The outbox count and oldest age describe every retained event awaiting dispatch. The cleanup gauge reports receipts expired for more than an hour (creation age over 25 hours). The prune counter measures rows removed by this process's maintenance job.
- The rules propose a business 5xx fraction above 1% sustained for five minutes with at least 20 requests in the five-minute window, and p95 above 300 ms sustained for ten minutes. The dashboard also exposes p99 against the proposed 750 ms target. The readiness rule covers failed probes and failed scrapes. Backlog rules fire after one minute above 10,000 pending events, oldest age over 24 hours, or stale idempotency receipts. T8 owns sustained-load measurements.

Run `npm run observability:check` for the provisioned dashboard, listener wiring, promtool rule parser and firing/quiet time series. Run `npm run observability:check -- --self-test` for the malformed and inert controls. [Evidence and screenshots](../docs/evidence/T7/README.md)
