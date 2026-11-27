import Fastify from 'fastify';
import { createAuthentication } from '../../src/adapters/http/authentication.js';
import { registerHealthRoutes } from '../../src/adapters/http/health.js';
import { expect, it } from 'vitest';
import { tenantFixture } from '../helpers/tenant-fixture.js';
import { bearer, jwtConfig } from '../helpers/jwt-fixture.js';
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

it.each(['authenticated', 'source'] as const)(
  'COUNTER-CAPACITY bounds %s keys without eviction or borrowing the other partition',
  async (kind) => {
    let time = Math.ceil(Date.now() / 60000) * 60000;
    const auth = createAuthentication({ ...jwtConfig, now: () => time }, 2);
    const app = Fastify({ frameworkErrors: auth.frameworkErrors });
    auth.register(app);
    registerHealthRoutes(app, { check: async () => true });
    app.get('/limited', async () => ({ ok: true }));
    const authenticated = ['first', 'second', 'third'].map((sub) => ({
      url: '/limited',
      headers: { authorization: bearer({ sub }) },
    }));
    const sources = ['192.0.2.1', '192.0.2.2', '192.0.2.3'].map((remoteAddress) => ({
      url: '/limited',
      remoteAddress,
    }));
    const groups = kind === 'source' ? [sources, authenticated] : [authenticated, sources];
    try {
      for (const requests of groups) {
        const status = requests === authenticated ? 200 : 401;
        const quota = requests === authenticated ? 60 : 30;
        for (const request of requests.slice(0, 2))
          expect((await app.inject(request)).statusCode).toBe(status);
        const blocked = await app.inject(requests.at(2)!);
        expect(blocked.statusCode, 'reject a new key at capacity').toBe(429);
        expect(blocked.headers['retry-after']).toBe('60');
        expect(blocked.headers['content-type']).toContain('application/problem+json');
        expect(blocked.json()).toMatchObject({ status: 429, code: 'rate_limited' });
        for (const request of requests.slice(0, 2)) {
          for (let count = 1; count < quota; count++)
            expect((await app.inject(request)).statusCode).toBe(status);
          expect((await app.inject(request)).statusCode).toBe(429);
        }
      }
      for (const url of ['/healthz', '/readyz'])
        expect(
          (
            await app.inject({
              url,
              remoteAddress: '192.0.2.3',
              headers: authenticated.at(2)!.headers,
            })
          ).statusCode,
        ).toBe(200);
      time += 59999;
      for (const requests of groups)
        expect((await app.inject(requests.at(2)!)).headers['retry-after']).toBe('1');
      time++;
      for (const requests of groups)
        expect((await app.inject(requests.at(2)!)).statusCode).toBe(
          requests === authenticated ? 200 : 401,
        );
    } finally {
      await app.close();
    }
  },
);
