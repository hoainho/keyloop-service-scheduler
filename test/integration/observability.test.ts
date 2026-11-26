import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { bearer } from '../helpers/jwt-fixture.js';
import { server } from '../helpers/observability-server.js';

const f = bookingFixture();
const future = { ...requestBody, startAt: '2099-12-01T09:00:00Z' };
it('T7-LOG correlates accepted and rejected requests and excludes private fields', async () => {
  const s = await server(f.db.url);
  try {
    const authorization = bearer();
    const id = randomUUID();
    const ok = await fetch(s.url + '/appointments', {
      method: 'POST',
      headers: {
        authorization,
        'x-request-id': id,
        'idempotency-key': 'secret-receipt',
        'content-type': 'application/json',
      },
      body: JSON.stringify(future),
    });
    expect(ok.status).toBe(201);
    expect(ok.headers.get('x-request-id')).toBe(id);
    const durable = await f.db.c.query('select request_id from outbox_events');
    expect(JSON.stringify(durable.rows[0])).toContain(id);
    for (const path of ['/appointments?private=secret-query', '/private-path/%zz']) {
      const rejected = await fetch(s.url + path, { headers: { 'x-request-id': 'x'.repeat(500) } });
      expect(rejected.status).toBe(401);
      const rejectedId = ((await rejected.json()) as { requestId: string }).requestId;
      expect(rejectedId).toMatch(/^[a-f0-9-]{36}$/);
      expect(rejected.headers.get('x-request-id')).toBe(rejectedId);
      await expect.poll(s.logs).toContain(rejectedId);
      const records = s
        .logs()
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ requestId: rejectedId, statusCode: 401 }),
        ]),
      );
    }
    expect(
      s
        .logs()
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toContainEqual(expect.objectContaining({ requestId: id, statusCode: 201 }));
    for (const value of [
      authorization.slice(7),
      future.customerId,
      future.vehicleId,
      'secret-query',
      'private-path',
      'secret-receipt',
      'x'.repeat(500),
    ])
      expect(s.logs()).not.toContain(value);
  } finally {
    await s.close();
  }
});

it('T7-METRICS observes committed creation, replay, conflict and durable backlog on private listener', async () => {
  const s = await server(f.db.url);
  try {
    expect(s.ready.metricsHost).toBe('127.0.0.1');
    expect((await fetch(s.url + '/metrics')).status).toBe(404);
    const scrape = async () => {
      const reply = await fetch('http://127.0.0.1:' + s.ready.metricsPort + '/metrics');
      expect(reply.status).toBe(200);
      return reply.text();
    };
    expect(await scrape()).toContain('keyloop_bookings_created_total 0');
    await fetch(s.url + '/readyz');
    for (const [key, status, created, conflicts] of [
      ['one', 201, 1, 0],
      ['one', 201, 1, 0],
      ['two', 409, 1, 1],
    ] as const) {
      expect((await f.post(future, key, s.url)).status).toBe(status);
      const body = await scrape();
      expect(body).toContain('keyloop_bookings_created_total ' + created);
      expect(body).toContain('keyloop_booking_conflicts_total ' + conflicts);
      expect(body).toContain('keyloop_outbox_pending 1');
      console.log('booking', status, 'created', created, 'conflicts', conflicts, 'pending', 1);
    }
    await fetch(s.url + '/appointments/' + future.vehicleId, {
      headers: { authorization: bearer() },
    });
    const metrics = await scrape();
    expect(metrics).toContain('route="/appointments/:id"');
    expect(metrics).toMatch(
      /keyloop_http_requests_total\{[^}]*route="\/appointments"[^}]*outcome="2xx"[^}]*\} 2/,
    );
    expect(metrics).toContain('keyloop_http_duration_seconds_bucket');
    expect(metrics).toMatch(/keyloop_pool_wait_seconds_count [1-9]/);
    expect(metrics).toMatch(/keyloop_outbox_oldest_seconds [0-9]/);
    expect(metrics).toContain('keyloop_idempotency_cleanup_stale 0');
    expect(metrics).toContain('keyloop_ready 1');
    expect(metrics).not.toContain(future.vehicleId);
  } finally {
    await s.close();
  }
});

it('T7-CONFLICT-RATE counts completed booking posts and excludes reads of the same route', async () => {
  const app = await server(f.db.url);
  const scrape = async () =>
    (await fetch('http://127.0.0.1:' + app.ready.metricsPort + '/metrics')).text();
  try {
    expect(
      (await fetch(app.url + '/appointments', { headers: { authorization: bearer() } })).status,
    ).toBe(200);
    for (const [key, status, posts, conflicts] of [
      ['create', 201, 1, 0],
      ['create', 201, 2, 0],
      ['conflict', 409, 3, 1],
    ] as const) {
      expect((await f.post(future, key, app.url)).status).toBe(status);
      const samples = (await scrape()).split('\n');
      expect(samples).toContain('keyloop_booking_requests_total ' + posts);
      expect(samples).toContain('keyloop_booking_conflicts_total ' + conflicts);
    }
  } finally {
    await app.close();
  }
});
