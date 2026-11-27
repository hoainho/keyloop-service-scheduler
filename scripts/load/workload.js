/* global __ENV, open */
import http from 'k6/http';
import exec from 'k6/execution';
import { check } from 'k6';
import { Counter, Rate } from 'k6/metrics';
import { booking, id } from './catalog.mjs';

const fixture = JSON.parse(open(__ENV.FIXTURE));
if (
  !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(fixture.api) ||
  !/^t8-[0-9a-f-]{36}$/.test(fixture.owner)
)
  throw new Error('Expected owned loopback fixture');
const phase = __ENV.PHASE;
const ordinary = phase === 'ordinary',
  race = phase === 'race';
const duration = ordinary ? '300s' : '30s';
const arrival = (fn, rate, vus) => ({
  executor: 'constant-arrival-rate',
  exec: fn,
  rate,
  timeUnit: '1s',
  duration,
  preAllocatedVUs: vus,
  maxVUs: vus,
  gracefulStop: '30s',
});
const getOK = new Counter('get_ok'),
  booked = new Counter('new_bookings'),
  conflicts = new Counter('slot_conflicts');
const denied = new Counter('throttles'),
  unexpected = new Rate('server_errors');
const totals = [200, 201, 400, 401, 403, 404, 409, 422, 429, 500, 503].map((code) => [
  code,
  new Counter('status_' + code),
]);
const other = new Counter('other_status');
export const options = {
  maxRedirects: 0,
  batch: 10,
  batchPerHost: 10,
  summaryTrendStats: ['avg', 'max', 'p(95)', 'p(99)'],
  scenarios: race
    ? {
        contention: {
          executor: 'shared-iterations',
          vus: 1,
          iterations: 100,
          maxDuration: '5m',
          gracefulStop: '30s',
          exec: 'round',
        },
      }
    : { availability: arrival('getSlots', 20, 35), bookings: arrival('book', 5, 15) },
  thresholds: {
    checks: ['rate==1'],
    throttles: ['count==0'],
    server_errors: ['rate<0.01'],
    ...(race
      ? { new_bookings: ['count==100'], slot_conflicts: ['count==900'], http_reqs: ['count==1000'] }
      : {
          dropped_iterations: ['count==0'],
          get_ok: ['count>=' + (ordinary ? 6000 : 600)],
          new_bookings: ['count>=' + (ordinary ? 1500 : 150)],
          slot_conflicts: ['count==0'],
          http_req_duration: ['p(95)<300', 'p(99)<750'],
        }),
  },
};

function response(res) {
  const status = res.status;
  (totals.find(([code]) => code === status)?.[1] ?? other).add(1);
  denied.add(Number(status === 429));
  unexpected.add(status >= 500);
  booked.add(Number(status === 201));
  conflicts.add(Number(status === 409));
}
function params(subject, key) {
  return {
    redirects: 0,
    timeout: '5s',
    headers: {
      authorization: 'Bearer ' + fixture.tokens.at(subject),
      ...(key ? { 'content-type': 'application/json', 'idempotency-key': key } : {}),
    },
  };
}
export function getSlots() {
  const i = exec.scenario.iterationInTest,
    subject = i % 100,
    tenant = subject % 2;
  const body = booking(fixture.firstDay, i);
  const res = http.get(
    fixture.api +
      '/dealerships/' +
      body.dealershipId +
      '/availability?serviceTypeId=' +
      id(4, tenant) +
      '&date=' +
      body.startAt.slice(0, 10),
    params(subject),
  );
  response(res);
  getOK.add(
    Number(
      check(res, {
        'availability returns slots': (r) => r.status === 200 && Array.isArray(r.json('slots')),
      }),
    ),
  );
}
export function book() {
  const i = exec.scenario.iterationInTest + (ordinary ? 200 : 0);
  const res = http.post(
    fixture.api + '/appointments',
    JSON.stringify(booking(fixture.firstDay, i)),
    params(i % 100, phase + '-' + i),
  );
  response(res);
  check(res, { 'new appointment created': (r) => r.status === 201 && !!r.json('appointmentId') });
}
export function round() {
  const n = exec.scenario.iterationInTest,
    tenant = n % 2;
  const requests = Array.from({ length: 10 }, (_, j) => {
    const i = n * 10 + j,
      subject = 2 * ((Math.floor(n / 2) * 10 + j) % 50) + tenant;
    return [
      'POST',
      fixture.api + '/appointments',
      JSON.stringify(booking(fixture.firstDay, i, true)),
      params(subject, 'race-' + i),
    ];
  });
  const results = http.batch(requests);
  results.forEach(response);
  check(results, {
    'one creation and nine slot conflicts per round': (rs) =>
      rs.filter((r) => r.status === 201).length === 1 &&
      rs.filter((r) => r.status === 409 && r.json('code') === 'slot_unavailable').length === 9,
  });
}
