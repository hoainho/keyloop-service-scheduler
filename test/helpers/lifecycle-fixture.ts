import { expect } from 'vitest';
import { bookingFixture } from './booking-fixture.js';
import { ids, stamp } from './schema-fixture.js';

export function lifecycleFixture() {
  const f = bookingFixture();
  async function call(path: string, method = 'GET', body?: unknown, key?: string, base = f.base) {
    const response = await fetch(base + '/appointments' + path, {
      method,
      headers: {
        authorization: f.authorization(base),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(key === undefined ? {} : { 'idempotency-key': key }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      type: response.headers.get('content-type'),
      body: (await response.json()) as {
        appointmentId: string;
        code: string;
        appointments: { appointmentId: string }[];
        alternatives: { startAt: string; endAt: string }[];
      },
    };
  }
  async function booked() {
    const response = await f.post();
    expect(response.status).toBe(201);
    return response.body.appointmentId;
  }
  const move = (id: string, hm: string, version = 1, key = 'move') =>
    call(
      '/' + id + '/reschedule',
      'POST',
      { dealershipId: ids.D1, startAt: stamp(hm), expectedVersion: version },
      key,
    );
  const cancel = (id: string) => call('/' + id + '/cancel', 'POST');
  async function history(id: string) {
    return (
      await f.db.c.query(
        `SELECT r.version, r.status, r.start_at, r.end_at, r.duration_minutes, r.service_type_id,
 e.event_type FROM appointment_revisions r LEFT JOIN outbox_events e
 ON (r.dealership_id,r.appointment_id,r.version)=(e.dealership_id,e.appointment_id,e.appointment_version)
 WHERE r.appointment_id=$1 ORDER BY r.version`,
        [id],
      )
    ).rows;
  }
  return { f, call, booked, move, cancel, history };
}
