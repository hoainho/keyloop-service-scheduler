import { Counter, Gauge, Histogram, Registry } from 'prom-client';
import type pg from 'pg';
import type { ReadinessProbe } from '../../application/ports/readiness.js';
import { transaction } from '../booking-transaction.js';

export class SchedulerMetrics {
  readonly registry = new Registry();
  private readonly registers = [this.registry];
  private readonly eligible = new Counter({
    name: 'keyloop_eligible_requests_total',
    help: 'Completed eligible business requests for the availability SLI.',
    labelNames: ['outcome'],
    registers: this.registers,
  });
  constructor() {
    this.eligible.inc({ outcome: 'success' }, 0);
    this.eligible.inc({ outcome: 'failure' }, 0);
  }
  private readonly requests = new Counter({
    name: 'keyloop_http_requests_total',
    help: 'Completed public HTTP requests.',
    labelNames: ['route', 'outcome'],
    registers: this.registers,
  });
  private readonly duration = new Histogram({
    name: 'keyloop_http_duration_seconds',
    help: 'Time to complete a public HTTP request.',
    labelNames: ['route', 'outcome'],
    buckets: [0.005, 0.025, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
    registers: this.registers,
  });
  readonly created = new Counter({
    name: 'keyloop_bookings_created_total',
    help: 'New bookings after commit, excluding replays.',
    registers: this.registers,
  });
  readonly bookingRequests = new Counter({
    name: 'keyloop_booking_requests_total',
    help: 'All completed POST /appointments responses, including replays and failures.',
    registers: this.registers,
  });
  readonly conflicts = new Counter({
    name: 'keyloop_booking_conflicts_total',
    help: 'Booking requests completed with HTTP 409.',
    registers: this.registers,
  });
  readonly poolWait = new Histogram({
    name: 'keyloop_pool_wait_seconds',
    help: 'Application write transaction pool acquisition time.',
    registers: this.registers,
  });
  readonly pruned = new Counter({
    name: 'keyloop_idempotency_pruned_total',
    help: 'Expired receipts deleted by this process.',
    registers: this.registers,
  });
  private readonly pending = this.gauge(
    'keyloop_outbox_pending',
    'Committed events awaiting dispatch.',
  );
  private readonly oldest = this.gauge(
    'keyloop_outbox_oldest_seconds',
    'Age of oldest durable pending event, zero when empty.',
  );
  private readonly stale = this.gauge(
    'keyloop_idempotency_cleanup_stale',
    'Whether a receipt expired more than an hour ago.',
  );
  private readonly ready = this.gauge(
    'keyloop_ready',
    'Current database readiness probe, one when ready.',
  );

  private gauge(name: string, help: string) {
    return new Gauge({ name, help, registers: this.registers });
  }

  completed(route: string, status: number, seconds: number, authenticated: boolean) {
    if (
      route === '/appointments' ||
      route.startsWith('/appointments/') ||
      route.startsWith('/dealerships/')
    ) {
      if (status >= 200 && status < 300) this.eligible.inc({ outcome: 'success' });
      else if (status >= 500 || (status === 429 && authenticated))
        this.eligible.inc({ outcome: 'failure' });
    }
    const outcome = Math.floor(status / 100) + 'xx';
    this.requests.inc({ route, outcome });
    this.duration.observe({ route, outcome }, seconds);
  }

  async scrape(pool: pg.Pool, probe: ReadinessProbe) {
    this.ready.set(Number(await probe.check()));
    const result = await transaction(pool, performance.now() + 1500, 'read', (c) =>
      c.query<{
        pending: string;
        oldest: string;
        stale: boolean;
      }>(`SELECT count(*) AS pending, COALESCE(extract(epoch FROM statement_timestamp()-min(occurred_at)),0) AS oldest,
    EXISTS(SELECT 1 FROM public.idempotency_keys WHERE expires_at < statement_timestamp()-interval '1 hour') AS stale
    FROM public.outbox_events`),
    );
    const row = result.rows[0]!;
    this.pending.set(Number(row.pending));
    this.oldest.set(Math.max(0, Number(row.oldest)));
    this.stale.set(Number(row.stale));
    return this.registry.metrics();
  }
}
