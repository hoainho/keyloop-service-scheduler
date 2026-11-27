# 0007 Observability and capacity

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. T0 implemented readiness. T7 exercised the signals and private management listener on the real service. Independent review remains pending; T8 owns sustained-load evidence.

## Context

A scheduler must say whether it is healthy, whether it is close to its limits, and whether bookings are failing, without leaking customer data and without making telemetry a booking dependency. Capacity numbers must be labelled as assumptions until measured.

## Options

1. Logs only. Rejected: no latency or conflict signal, no cross-hop trace.
2. A mandatory external telemetry stack. Rejected: booking must not depend on it.
3. Pino logs always; opt-in OpenTelemetry traces and Prometheus metrics with a provisioned dashboard and alerts; a separate readiness pool. **Chosen.**

## Decision

- **Health.** `/healthz` never touches the database. `/readyz` uses its own max-1 pool and a 500 ms end-to-end deadline, so saturating the application pool cannot hide or cause a readiness answer. Single-flight concurrent probes only; no cached success after DB loss. Both pools close after HTTP drain. (T0, implemented.)
- **Pools.** Application pool max 10 plus readiness max 1.
- **Signals (T7).** RED metrics, p95/p99, conflicts, pool wait, readiness, outbox pending and age, idempotency cleanup. Linked trace HTTP, application, outbox enqueue and `pg`. Metric labels are route templates and bounded outcomes only. Alerts: 5xx above 1% over 5 minutes with a traffic guard, p95 above 300 ms over 10 minutes, readiness, outbox and cleanup backlog. Exporter failure never blocks a booking.
- **Management listener.** Metrics on a private `:9090` listener (loopback natively; inside the isolated Compose network, published to loopback only), never a tenant route.
- **Capacity.** Assumptions and arithmetic are in [system-design section 9](../system-design.md#9-capacity-assumptions-and-arithmetic): 640 appointments per day, about 0.044 attempts per second, 22 database connections, about 456 MiB per year. They are inputs, not measurements. SLO figures are proposals; T8 measures a fixed local workload and reports the actual values, including a miss.
- **Runtime tracing.** Node 22.22.3 preloads the instrumentation hook before the emitted Fastify entry point. The official PostgreSQL 16.16 run observed linked HTTP, booking, enqueue and pg spans and a committed traceparent. A rejected enqueue produced error spans and a rollback with no event. The OTLP outage control returned HTTP 503 from the collector while the booking committed.
- **Denominators.** The business RED alert includes all completed appointment and dealership HTTP responses. Availability uses eligible successes, business 5xx and authenticated throttles. The playback measured 43 business responses, eight eligible successes and zero eligible failures. The authenticated throttle control measured 59 successes out of 60 eligible responses. The 30-day availability target remains a proposal.

## Consequences

- A second pool costs one connection per replica but keeps the readiness answer honest under load.
- Observability adds dependencies and configuration that must stay opt-in and low-cardinality.
- Latency from a hosted runner or a laptop is not a benchmark; claims are tied to the recorded local environment.

## Where to verify

The [T7 evidence index](../evidence/T7/README.md) links the real-process tests, promtool controls, screenshots and playback. The [operator guide](../../observability/README.md) specifies listeners, signals, thresholds and reproduction commands. T0 readiness tests still cover the separate pool and 500 ms deadline. T8 owns the local load and resilience runs.

## T8 local measurement

The 300-second ordinary phase returned 6,000 availability successes and 1,501 new bookings. HTTP latency was 21.44 ms at p95 and 25.82 ms at p99. There were zero 429s, 5xx responses, slot conflicts or dropped iterations. Including warmup, PostgreSQL held 1,651 appointments, receipts and confirmed events, with zero overlapping pairs. In a separate one-pair fixture, 100 rounds produced 100 bookings and 900 conflicts out of 1,000 requests. The measured system used Node 22.22.3, PostgreSQL 16.16 and native k6 2.4.0 on an Apple M4 Pro with 48 GiB host memory and four Docker CPUs. Metrics were enabled and trace export disabled. The 30-day availability SLO remains a proposal. [Measurements and environment](../evidence/T8/README.md)

At measured revision `96f59d6`, all three healthy k6 phases exited 0 and the failing fixture exited 99. The subsequent production patch at `8fbec79` changes HTTP keep-alive and the grace timer only after shutdown starts, leaving the measured request path intact. The real PostgreSQL barrier test observed the booking commit and exit in 64 ms when released, and rollback and exit in 769 ms when held beyond a 750 ms grace. Shutdown retains the external five-second limit. [Barrier and recovery evidence](../evidence/T8/DRAIN-green.txt)
