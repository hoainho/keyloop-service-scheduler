import { expect, it, vi } from 'vitest';
import Ajv from 'ajv';
import { tenantFixture } from '../helpers/tenant-fixture.js';
import { bearer } from '../helpers/jwt-fixture.js';
import { requestBody } from '../helpers/booking-fixture.js';
import { ids, stamp } from '../helpers/schema-fixture.js';
const f = tenantFixture();
it('SERIALIZED-CONTRACT validates observed status, media type and body against the served operation', async () => {
  const headers = { authorization: bearer(), 'idempotency-key': 'contract' };
  const spec = await f.app.inject({ url: '/docs/json', headers });
  expect(spec.statusCode).toBe(200);
  const document = spec.json();
  expect(document.components.securitySchemes.bearerAuth).toMatchObject({
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  const ajv = new Ajv.Ajv({ strict: false, validateFormats: false });
  ajv.addSchema({ ...document, $id: 'urn:keyloop:api' });
  async function call(
    method: 'GET' | 'POST',
    path: string,
    url: string,
    status: number,
    payload?: Record<string, unknown>,
    authorization = headers.authorization,
  ) {
    const response = await f.app.inject({
      method,
      url,
      headers: { ...headers, authorization },
      ...(payload ? { payload } : {}),
    });
    expect(response.statusCode).toBe(status);
    const operation = new Map(Object.entries(document.paths)).get(path) as Record<
      string,
      { responses: Record<string, { content: Record<string, { schema: object }> }> }
    >;
    const op = new Map(Object.entries(operation)).get(method.toLowerCase())!;
    expect(op.responses).toHaveProperty(String(status));
    const type = status < 300 ? 'application/json' : 'application/problem+json';
    expect(response.headers['content-type']).toContain(type);
    const schema = new Map(
      Object.entries(new Map(Object.entries(op.responses)).get(String(status))!.content),
    ).get(type)!.schema;
    const validate = ajv.compile(
      JSON.parse(
        JSON.stringify(schema).replaceAll('"#/components/', '"urn:keyloop:api#/components/'),
      ),
    );
    expect(validate(response.json()), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({}), 'schema requires response fields').toBe(false);
    return response.json();
  }
  const connect = vi.spyOn(f.pool, 'connect');
  const cancel = '/appointments/' + ids.C11 + '/cancel';
  const mismatch = await call('POST', '/appointments/{id}/cancel', cancel, 403, {
    dealershipId: ids.D2,
  });
  expect(mismatch).toMatchObject({
    type: 'urn:keyloop:problem:tenant_mismatch',
    status: 403,
    code: 'tenant_mismatch',
    alternatives: [],
  });
  const unexpected = await call('POST', '/appointments/{id}/cancel', cancel, 400, {
    dealershipId: ids.D1,
  });
  expect(unexpected).toMatchObject({ status: 400, code: 'invalid_request' });
  expect(connect).not.toHaveBeenCalled();
  expect(f.pool.totalCount).toBe(0);
  connect.mockRestore();
  const a = await call('POST', '/appointments', '/appointments', 201, requestBody);
  const target = '/appointments/' + a.appointmentId;
  await call('GET', '/appointments/{id}', target, 200);
  await call('GET', '/appointments', '/appointments', 200);
  await call('POST', '/appointments/{id}/reschedule', target + '/reschedule', 200, {
    dealershipId: ids.D1,
    startAt: stamp('11:00'),
    expectedVersion: 1,
  });
  await call('POST', '/appointments/{id}/cancel', target + '/cancel', 200);
  await call(
    'GET',
    '/dealerships/{id}/availability',
    '/dealerships/' + ids.D1 + '/availability?serviceTypeId=' + ids.S60 + '&date=2026-12-01',
    200,
  );
  await call('GET', '/appointments', '/appointments', 401, undefined, '');
  await call('POST', '/appointments', '/appointments', 403, {
    ...requestBody,
    dealershipId: ids.D2,
  });
  await call('POST', '/appointments', '/appointments', 409, {
    ...requestBody,
    startAt: stamp('15:00'),
  });
  await call('GET', '/appointments/{id}', '/appointments/' + ids.C11, 404);
  await call('POST', '/appointments', '/appointments', 400, {});
  expect((await f.app.inject({ url: '/docs/', headers })).headers['content-type']).toContain(
    'text/html',
  );
});

it('PROBE-CONTRACT publishes the exact public liveness and both readiness representations', async () => {
  const spec = (
    await f.app.inject({ url: '/docs/json', headers: { authorization: bearer() } })
  ).json();
  for (const [path, status, label] of [
    ['/healthz', '200', 'ok'],
    ['/readyz', '200', 'ready'],
    ['/readyz', '503', 'not_ready'],
  ] as const) {
    const op = (
      new Map(Object.entries(spec.paths)).get(path) as {
        get: { security: string[]; responses: object };
      }
    ).get;
    expect(op.security).toEqual([]);
    const representation = Object.entries(op.responses).find(([code]) => code === status)?.[1] as {
      content?: Record<string, { schema: object }>;
    };
    expect(representation?.content?.['application/json']?.schema).toMatchObject({
      required: ['status'],
      properties: { status: { enum: [label] } },
    });
  }
});
