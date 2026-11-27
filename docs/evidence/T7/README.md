# T7 observability evidence

Released base `48abd9f6293bf0dc3beccb2a963b1d8fa2697ba2`. The clean inherited `npm ci && npm run verify` exited 0 on Node 22.22.3, official PostgreSQL 16.16 and default Ryuk. All 411 tests, the four security gates and startup smoke passed. [Inherited transcript](inherited.txt)

| Criterion | Observed behavior | Evidence |
| --- | --- | --- |
| LOG | Accepted UUID in response, Pino completion and committed event. Auth failures and malformed paths carry the generated ID. The log assertions check the actual bearer, customer and vehicle IDs, key and query canaries. | [Red](LOG-red.txt) · [Green](LOG-green.txt) |
| METRICS | Private loopback listener accepts an unauthenticated scrape. Create, replay and conflict produce creation totals 1/1/1, conflict totals 0/0/1, and one pending event. Labels contain route templates and status classes. | [Red](METRICS-red.txt) · [Green](METRICS-green.txt) |
| TRACE | Production Node ESM start command, actual HTTP and pg. Span and parent IDs connect HTTP, application, enqueue and SQL. The failing enqueue has error status, a linked SQL rollback and zero durable events. The unavailable collector receives an export attempt while booking returns 201. | [Red](TRACE-red.txt) · [Green](TRACE-green.txt) |
| ISOLATION | A thrown creation-counter error initially changed the response after commit. The fix preserves 201 and one committed event. | [Red](ISOLATION-red.txt) · [Green](ISOLATION-green.txt) |
| SLI | 59 successes and one authenticated throttle enter the denominator. Anonymous denials, invalid-source throttling, a 409 and liveness are excluded. The same scrape observes stale receipts and a 25-hour-old event. | [Red](SLI-red.txt) · [Green](SLI-green.txt) |
| STACK | The validator initially rejected missing profile services. Promtool parsed five real rules and passed firing/quiet series. A syntax error and a valid but inert expression fail for different recorded reasons. | [Red](STACK-red.txt) · [Green](STACK-green.txt) · [Malformed](malformed-alert.txt) · [Inert](inert-alert.txt) |
| DELIVERY | Both full verification and the hosted docs job invoke the provisioned-stack check. The docs job and full verification also run the promtool negative controls. | [Red](DELIVERY-red.txt) · [Green](DELIVERY-green.txt) |

The LOG/METRICS/STACK reds were reproduced at test-only commit `75a9121` after adding a TypeScript response annotation and adjusting the promtool runner for non-root Linux containers. The source and package scripts at that commit match released T6. Each paired capture records the command, Node version, source head and exit. SLI and ISOLATION are incremental controls against the initial telemetry implementation. External CI results and final verification are recorded against the PR head to avoid a self-referential commit.

## Live stack

The uniquely labelled Compose playback ran on the pinned Node, Prometheus, Jaeger, Grafana and official PostgreSQL images. It recorded 43 completed business responses, zero 5xx, eight eligible successes and no eligible failures. The durable outbox held one confirmed, one rescheduled and one cancelled event. The playback removed five owned containers, one volume and one network, with zero leftovers. [Transcript](playback.txt) · [Replay and T9 recording commands](../../../observability/README.md)

| Jaeger booking trace | Grafana dashboard | Management metrics |
| --- | --- | --- |
| [![Linked HTTP, booking, pg and outbox spans](jaeger.png)](jaeger.png) | [![Live RED, conflicts and durable backlog](grafana.png)](grafana.png) | [![Live management scrape](metrics.png)](metrics.png) |

Scoped NanoBrain returned `{"results":[],"total":0,"query_ms":5}` for the session-context search, `{"count":0,"symbols":[]}` for `buildApp`, and `{"count":0,"impacted":null,"node":"src/app.ts"}` for the impact query. The author used local source and the design at `746e1e3`.

## Booking conflict rate continuation

The checkpoint at `20b91cb` passed 419 tests and stopped at the inherited T1 SLO qualifier check. The original output and the focused reproduction are preserved. The approved qualifier was restored alongside the T7 synthetic measurement description. [Checkpoint exit 1](conflict-rate/checkpoint-verify.txt) · [T1 red](conflict-rate/docs-red.txt) · [T1 green](conflict-rate/docs-green.txt)

The numerator counts completed booking POSTs returning 409. The denominator counts every completed POST to the booking creation route, including replays and other failures. A GET on the same URL leaves both counters unchanged. Promtool exercised a one-third fraction and an empty result after traffic stopped. Chromium observed **33.3%** on the provisioned dashboard during the synthetic create/replay/conflict sequence. [HTTP red](conflict-rate/rate-red.txt) · [HTTP green](conflict-rate/rate-green.txt) · [Panel red](conflict-rate/stack-red.txt) · [Panel and promtool green](conflict-rate/stack-green.txt) · [Playback](conflict-rate/playback.txt) · [Refreshed dashboard](conflict-rate/grafana.png)

## PR #8 trace-state privacy correction

The inherited pre-fix actual-main integration tree `da0d8f6286bcbca168420811137d5a38f3ac53db` passed the independent clean gate (423/423); hosted exact-tree [push 45942742045](https://github.com/hoainho/keyloop-service-scheduler/actions/runs/45942742045) passed 7/7. Those results are reused, not rerun as a pre-fix baseline. Main was `1eaf20d5d0309e86422bbfffef139d720b5da197`; the published author head was `3592142e62ad8ad1572f44f1b4b1c4dc4704b81d`.

The existing built-entry `observability-trace` fixture now sends a synthetic W3C `tracestate` sentinel to its owned loopback collector. The unchanged test failed all three modes at `OTLP envelope must omit inbound tracestate values`, with the actual serialized `traceState` field containing the sentinel; after projecting both span and parent contexts onto IDs, flags and remote-parent metadata, all three modes passed. The test also checks that serialized spans omit `traceState`, preserves the sampled remote HTTP parent and HTTP → booking → enqueue → pg chain, and verifies the exact committed outbox `traceparent`, rollback error status/zero events and collector-503 isolation. [Privacy red, exit 1](TRACE-STATE-red.txt) · [Unchanged privacy green, exit 0](TRACE-STATE-green.txt)

Both captures use Node 22.22.3, official PostgreSQL 16.16 and default Ryuk. They identify dirty author-branch snapshots, not an exact integrated release tree; the red header's base is the locally available ancestor selected by the existing capture wrapper, while green explicitly names actual main. Final exact-tree verification and native PR/push event receipts are reported separately to avoid self-referential captures. Historical T7 captures are unchanged.

Existing nonblocking P3 advisory only: `prom-client@15.1.3` is deprecated in favor of `@prometheus-io/client`. No dependency migration, schema, endpoint, CI or T8/T9 change is included.
