import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { bearer } from '../helpers/jwt-fixture.js';
import { server } from '../helpers/observability-server.js';
const f = bookingFixture();
it('T7-SLI counts authenticated throttling and excludes denials and expected conflicts', async () => {
  const s = await server(f.db.url);
  try {
    const body = { ...requestBody, startAt: '2099-12-01T09:00:00Z' };
    expect((await f.post(body, 'created', s.url)).status).toBe(201);
    expect((await f.post(body, 'conflict', s.url)).status).toBe(409);
    const headers = { authorization: bearer() };
    for (let i = 0; i < 58; i++)
      expect((await fetch(s.url + '/appointments', { headers })).status).toBe(200);
    expect((await fetch(s.url + '/appointments', { headers })).status).toBe(429);
    for (let i = 0; i < 30; i++) expect((await fetch(s.url + '/appointments')).status).toBe(401);
    expect((await fetch(s.url + '/appointments')).status).toBe(429);
    await fetch(s.url + '/healthz');
    await f.db.c
      .query(`UPDATE idempotency_keys SET created_at=statement_timestamp()-interval '26 hours',expires_at=statement_timestamp()-interval '2 hours';
    UPDATE outbox_events SET occurred_at=statement_timestamp()-interval '25 hours'`);
    const metrics = await (
      await fetch('http://127.0.0.1:' + s.ready.metricsPort + '/metrics')
    ).text();
    expect(metrics).toContain('keyloop_eligible_requests_total{outcome="success"} 59');
    expect(metrics).toContain('keyloop_eligible_requests_total{outcome="failure"} 1');
    expect(metrics).toContain('keyloop_idempotency_cleanup_stale 1');
    expect(metrics).toMatch(/keyloop_outbox_oldest_seconds 9000[0-9]/);
    console.log(
      '59 successes, one authenticated 429; eligible denominator 60; stale cleanup and 25h pending event observed',
    );
  } finally {
    await s.close();
  }
});
