# 0007 Observability and capacity

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. T0 implements readiness. T7 supplies telemetry and T8 supplies load evidence.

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
- **Tracing limits.** A scratch spike showed Node 22.22.3 ESM `node:http` and `pg` spans in one trace using the OpenTelemetry instrumentation loader plus a preload on an alternate PostgreSQL 16.15 image. It did not use Fastify, NodeNext, the official image or hosted CI. The loader and preload tuple must be re-proved in T7 on the real app; "it worked in scratch" is not evidence for it.

## Consequences

- A second pool costs one connection per replica but keeps the readiness answer honest under load.
- Observability adds dependencies and configuration that must stay opt-in and low-cardinality.
- Latency from a hosted runner or a laptop is not a benchmark; claims are tied to the recorded local environment.

## Where to verify

Today: `test/integration/readiness.pg.test.ts` and `test/unit/readiness.test.ts` (exact 500 ms on a fake clock, separate pool under saturation, external 1,500 ms ceiling for a stalled DB, cleanup). Not yet written: T7 `observability.test.ts`, `observability:check` with an inert-alert fixture, promtool fire and quiet fixtures; T8 local k6 run, `resilience.test.ts`.
