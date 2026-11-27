import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { server } from '../helpers/observability-server.js';

interface Span {
  name: string;
  scope: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceState?: string;
  flags: number;
  status?: { code: number };
  kind: number;
}
const f = bookingFixture();
const traceId = '1234567890abcdef1234567890abcdef';
const remoteParentId = '1234567890abcdef';
const traceStateCanary = 'fixture-private-tracestate';
for (const mode of ['commit', 'rollback', 'outage'] as const) {
  it('T7-TRACE ' + mode + ' exercises built HTTP application and pg via OTLP', async () => {
    const spans: Span[] = [];
    const envelopes: string[] = [];
    let attempts = 0;
    const collector = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      if (req.url === '/v1/traces') {
        attempts++;
        const envelope = Buffer.concat(chunks).toString();
        envelopes.push(envelope);
        for (const r of JSON.parse(envelope).resourceSpans)
          for (const scope of r.scopeSpans)
            for (const span of scope.spans) spans.push({ ...span, scope: scope.scope.name });
      }
      res
        .writeHead(mode === 'outage' ? 503 : 200, { 'content-type': 'application/json' })
        .end('{}');
    });
    collector.listen(0, '127.0.0.1');
    await once(collector, 'listening');
    const address = collector.address();
    if (!address || typeof address === 'string') throw new Error('missing collector port');
    try {
      const app = await server(f.db.url, {
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:' + address.port + '/v1/traces',
        OTEL_BSP_SCHEDULE_DELAY: '50',
      });
      try {
        if (mode === 'rollback')
          await f.db.c
            .query(`CREATE FUNCTION fail_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture rollback'; END$$;
        CREATE TRIGGER reject_event BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION fail_enqueue()`);
        const reply = await fetch(app.url + '/appointments', {
          method: 'POST',
          headers: {
            authorization: f.authorization(app.url),
            'content-type': 'application/json',
            'idempotency-key': mode,
            traceparent: `00-${traceId}-${remoteParentId}-01`,
            tracestate: `fixture=${traceStateCanary}`,
          },
          body: JSON.stringify({ ...requestBody, startAt: '2099-12-01T09:00:00Z' }),
        });
        expect(reply.status).toBe(mode === 'rollback' ? 500 : 201);
        expect((await f.counts()).events).toBe(mode === 'rollback' ? 0 : 1);
        expect((await fetch(app.url + '/healthz')).status).toBe(200);
        if (mode === 'outage')
          await expect.poll(() => attempts, { timeout: 5000 }).toBeGreaterThan(0);
        await expect
          .poll(() => spans.some((s) => s.name === 'booking.create'), { timeout: 5000 })
          .toBe(true);
        const book = spans.find((s) => s.name === 'booking.create')!;
        const linked = spans.filter((s) => s.traceId === book.traceId);
        const http = linked.find(
          (s) => s.scope === '@opentelemetry/instrumentation-http' && s.kind === 2,
        );
        const enqueue = linked.find((s) => s.name === 'outbox.enqueue');
        expect(book.traceId).toBe(traceId);
        expect(http?.parentSpanId).toBe(remoteParentId);
        expect(http?.flags).toBe(0x301); // Sampled, parent remote bit known and set.
        expect(book.flags).toBe(0x101); // Sampled, parent remote bit known and unset.
        expect(book.parentSpanId).toBe(http?.spanId);
        expect(enqueue?.parentSpanId).toBe(book.spanId);
        expect(
          linked.some(
            (s) =>
              s.scope === '@opentelemetry/instrumentation-pg' && s.parentSpanId === enqueue?.spanId,
          ),
        ).toBe(true);
        if (mode === 'rollback') {
          expect(book.status?.code).toBe(2);
          expect(enqueue?.status?.code).toBe(2);
          expect(
            linked.some(
              (s) => s.scope === '@opentelemetry/instrumentation-pg' && /rollback/i.test(s.name),
            ),
          ).toBe(true);
        } else {
          const row = await f.db.c.query('select traceparent from outbox_events');
          expect(row.rows[0].traceparent).toContain(book.traceId);
          expect(row.rows[0].traceparent).toBe(`00-${traceId}-${enqueue?.spanId}-01`);
        }
        console.log(
          mode,
          'trace',
          book.traceId,
          linked.map((s) => s.name).join(' -> '),
          'events',
          (await f.counts()).events,
        );
        expect(
          envelopes.join('\n'),
          'OTLP envelope must omit inbound tracestate values',
        ).not.toContain(traceStateCanary);
        for (const span of spans)
          expect(span.traceState, span.name + ' traceState').toBeUndefined();
        console.log(
          mode,
          'OTLP privacy: sentinel absent, traceState omitted; sampled remote parent and outbox linked',
        );
      } finally {
        await app.close();
      }
    } finally {
      await new Promise<void>((resolve) => collector.close(() => resolve()));
    }
  });
}
