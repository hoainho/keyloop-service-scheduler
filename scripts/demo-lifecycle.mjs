import assert from 'node:assert/strict';
const base = process.env.API_URL;
const origin = new URL(base);
assert.ok(
  origin.protocol === 'http:' &&
    origin.hostname === '127.0.0.1' &&
    origin.port &&
    !origin.username &&
    !origin.password,
);
const scenario = process.argv[2];
assert.ok(['booking', 'idempotency', 'cancel', 'reschedule'].includes(scenario), 'unknown demo');
const booking = {
  dealershipId: 'd1000000-0000-0000-0000-000000000001',
  customerId: 'c1100000-0000-0000-0000-000000000011',
  vehicleId: 'e1100000-0000-0000-0000-000000000011',
  serviceTypeId: '51600000-0000-0000-0000-000000000060',
  startAt: '2026-12-01T09:00:00Z',
};
async function request(path, method, status, body, key) {
  const r = await fetch(new URL(path, base), {
    method,
    redirect: 'error',
    headers: {
      authorization: process.env.DEMO_AUTHORIZATION,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await r.json();
  console.log(method, path, r.status);
  assert.equal(r.status, status);
  return result;
}
const created = await request('/appointments', 'POST', 201, booking, 'demo-book');
const path = '/appointments/' + created.appointmentId;
async function show(expectedStatus, version) {
  const current = await request(path, 'GET', 200);
  assert.equal(current.appointmentId, created.appointmentId);
  assert.equal(current.status, expectedStatus);
  assert.equal(current.version, version);
  console.log(current.status, 'v' + current.version, current.startAt, current.endAt);
  return current;
}
await show('confirmed', 1);
if (scenario === 'booking') {
  console.log('Booking confirmed', created.appointmentId);
} else if (scenario === 'idempotency') {
  const replay = await request('/appointments', 'POST', 201, booking, 'demo-book');
  assert.deepEqual(replay, created);
  console.log('Same key, same receipt', replay.appointmentId);
} else if (scenario === 'cancel') {
  const first = await request(path + '/cancel', 'POST', 200);
  const repeat = await request(path + '/cancel', 'POST', 200);
  assert.deepEqual(repeat, first);
  await show('cancelled', 2);
  const replacement = await request('/appointments', 'POST', 201, booking, 'demo-rebook');
  assert.notEqual(replacement.appointmentId, created.appointmentId);
  console.log('Rebooked', replacement.appointmentId);
} else {
  const body = {
    dealershipId: booking.dealershipId,
    expectedVersion: 1,
    startAt: '2026-12-01T11:00:00Z',
  };
  const first = await request(path + '/reschedule', 'POST', 200, body, 'demo-move');
  const repeat = await request(path + '/reschedule', 'POST', 200, body, 'demo-move');
  assert.deepEqual(repeat, first);
  const current = await show('confirmed', 2);
  assert.equal(Date.parse(current.startAt), Date.parse(body.startAt));
  console.log('Move replay returned the original receipt');
}
