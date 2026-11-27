import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { tenantFixture } from '../helpers/tenant-fixture.js';
import { token, bearer } from '../helpers/jwt-fixture.js';
import { ids, stamp } from '../helpers/schema-fixture.js';
import { requestBody } from '../helpers/booking-fixture.js';

const f = tenantFixture();
const list = (authorization: string) =>
  f.app.inject({ url: '/appointments', headers: { authorization, 'x-dealership-id': ids.D2 } });
it('JWT-VERIFY rejects unverified credentials before checkout and enforces 30 second claim boundaries', async () => {
  const now = f.now / 1000;
  const wrong = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const invalid = [
    '',
    token({ iss: 'wrong' }),
    token({ aud: 'wrong' }),
    token({ exp: undefined }),
    token({ exp: now - 30 }),
    token({ nbf: now + 31 }),
    token({ sub: '' }),
    token({ sub: undefined }),
    token({ sub: 'x'.repeat(129) }),
    token({ sub: 'bad\u0001subject' }),
    token({ dealershipId: [ids.D1, ids.D2] }),
    token({ dealershipId: undefined }),
    token({}, 'none'),
    token({}, 'HS256'),
    token({}, 'RS256', wrong),
  ];
  for (const value of invalid) {
    const res = await list('Bearer ' + value);
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  }
  expect(f.pool.totalCount).toBe(0);
  expect(
    (await list(bearer({ exp: now - 29, nbf: now + 30, sub: 'x'.repeat(128) }))).statusCode,
  ).toBe(200);
});
it('TENANT-DENIAL refuses route, list and write mismatches before opening a SQL connection', async () => {
  const headers = { authorization: bearer(), 'idempotency-key': 'scope-test' };
  for (const res of [
    await f.app.inject({
      url:
        '/dealerships/' + ids.D2 + '/availability?serviceTypeId=' + ids.S260 + '&date=2026-12-01',
      headers,
    }),
    await f.app.inject({ url: '/appointments?dealershipId=' + ids.D2, headers }),
    await f.app.inject({
      method: 'POST',
      url: '/appointments',
      payload: { ...requestBody, dealershipId: ids.D2 },
      headers,
    }),
    await f.app.inject({
      method: 'POST',
      url: '/appointments/' + randomUUID() + '/reschedule',
      payload: { startAt: stamp('11:00'), expectedVersion: 1, dealershipId: ids.D2 },
      headers,
    }),
  ])
    expect(res.statusCode).toBe(403);
  expect(f.pool.totalCount).toBe(0);
  expect(
    (
      await f.app.inject({
        url:
          '/dealerships/' + ids.D2 + '/availability?serviceTypeId=' + ids.S260 + '&date=2026-12-01',
        headers: { authorization: bearer({ dealershipId: ids.D2 }) },
      })
    ).statusCode,
  ).toBe(200);
});
it('SUBJECT-SCOPE isolates booking receipts within a dealership and checks foreign targets before replay', async () => {
  const post = (sub: string, startAt: string) =>
    f.app.inject({
      method: 'POST',
      url: '/appointments',
      headers: { authorization: bearer({ sub }), 'idempotency-key': 'shared' },
      payload: { ...requestBody, startAt },
    });
  const a = await post('alice', stamp('09:00')),
    b = await post('ben', stamp('11:00'));
  expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
  expect(a.json().appointmentId).not.toBe(b.json().appointmentId);
  expect((await post('alice', stamp('09:00'))).body).toBe(a.body);
  const headers = {
    authorization: bearer({ dealershipId: ids.D2 }),
    'x-dealership-id': ids.D1,
    'idempotency-key': 'shared',
  };
  for (const id of [a.json().appointmentId, randomUUID()]) {
    const target = '/appointments/' + id;
    const responses = [
      await f.app.inject({ url: target, headers }),
      await f.app.inject({ method: 'POST', url: target + '/cancel', headers }),
      await f.app.inject({
        method: 'POST',
        url: target + '/reschedule',
        payload: { dealershipId: ids.D2, expectedVersion: 1, startAt: stamp('12:00') },
        headers,
      }),
    ];
    for (const res of responses) {
      expect(res.statusCode).toBe(404);
      expect(res.json().code).toBe('object_not_found');
      expect(res.body).not.toContain(id);
    }
  }
  expect((await list(headers.authorization)).json()).toEqual({ appointments: [] });
  expect((await f.db.c.query('SELECT version FROM appointments')).rows).toEqual([
    { version: 1 },
    { version: 1 },
  ]);
});

it('JWT-TEMPORAL requires both NumericDate claims and accepts the bearer scheme case-insensitively', async () => {
  expect((await list(bearer({ nbf: undefined }))).statusCode).toBe(401);
  expect((await list(bearer().replace('Bearer ', 'bearer '))).statusCode).toBe(200);
});

it('SCOPE-FIRST returns 403 for an explicit foreign dealership before idempotency or SQL', async () => {
  const headers = { authorization: bearer() };
  for (const [url, payload] of [
    ['/appointments', { ...requestBody, dealershipId: ids.D2 }],
    [
      '/appointments/' + randomUUID() + '/reschedule',
      { dealershipId: ids.D2, expectedVersion: 1, startAt: stamp('12:00') },
    ],
  ] as const) {
    expect((await f.app.inject({ url, method: 'POST', headers, payload })).statusCode).toBe(403);
  }
  expect(f.pool.totalCount).toBe(0);
});
