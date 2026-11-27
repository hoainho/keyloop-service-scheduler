import { expect, it } from 'vitest';
import { tenantFixture } from '../helpers/tenant-fixture.js';
import { bearer } from '../helpers/jwt-fixture.js';
import { ids } from '../helpers/schema-fixture.js';
const f = tenantFixture();
it('AUTHENTICATED-LIMIT allows 60 across routes per tenant and subject, then resets on the next minute', async () => {
  const authorization = bearer();
  for (let i = 0; i < 60; i++)
    expect(
      (await f.app.inject({ url: '/appointments', headers: { authorization } })).statusCode,
    ).toBe(200);
  const blocked = await f.app.inject({ url: '/docs/json', headers: { authorization } });
  expect(blocked.statusCode).toBe(429);
  expect(blocked.headers['retry-after']).toBe('60');
  expect(blocked.json().code).toBe('rate_limited');
  for (const auth of [bearer({ sub: 'second' }), bearer({ dealershipId: ids.D2 })])
    expect(
      (await f.app.inject({ url: '/appointments', headers: { authorization: auth } })).statusCode,
    ).toBe(200);
  f.advance(59999);
  expect(
    (await f.app.inject({ url: '/appointments', headers: { authorization } })).headers[
      'retry-after'
    ],
  ).toBe('1');
  f.advance(1);
  expect(
    (await f.app.inject({ url: '/appointments', headers: { authorization } })).statusCode,
  ).toBe(200);
});
it('SOURCE-LIMIT shares 30 invalid and missing requests by socket IP despite forwarded headers', async () => {
  for (let i = 0; i < 30; i++)
    expect(
      (
        await f.app.inject({
          url: '/appointments',
          headers: {
            ...(i % 2 ? { authorization: 'Bearer invalid' } : {}),
            'x-forwarded-for': '192.0.2.' + i,
          },
        })
      ).statusCode,
    ).toBe(401);
  for (const url of ['/appointments', '/unknown', '/docs/json'])
    expect((await f.app.inject({ url })).statusCode).toBe(429);
  expect(
    (await f.app.inject({ url: '/appointments', remoteAddress: '192.0.2.99' })).statusCode,
  ).toBe(401);
  for (const url of ['/healthz', '/readyz'])
    expect((await f.app.inject({ url })).statusCode).toBe(200);
  expect(f.pool.totalCount).toBe(0);
  f.advance(60000);
  expect((await f.app.inject({ url: '/appointments' })).statusCode).toBe(401);
});

it('ROUTER-ERROR applies the IP quota and safe problem type before a route can match', async () => {
  const url = '/synthetic-canary/%zz';
  const authorized = await f.app.inject({ url, headers: { authorization: bearer() } });
  expect(authorized.statusCode).toBe(400);
  expect(authorized.headers['content-type']).toContain('application/problem+json');
  expect(authorized.body).not.toContain('synthetic-canary');
  for (let i = 0; i < 30; i++) expect((await f.app.inject({ url })).statusCode).toBe(401);
  expect((await f.app.inject({ url: '/appointments' })).statusCode).toBe(429);
  expect(f.pool.totalCount).toBe(0);
});
