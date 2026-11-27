import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids, stamp } from '../helpers/schema-fixture.js';
const f = bookingFixture();
it('concurrent same-key creates once and replays the committed response after clock and server change', async () => {
  const responses = await Promise.all(Array.from({ length: 10 }, () => f.post()));
  expect(responses.map((r) => r.status)).toEqual(Array(10).fill(201));
  expect(new Set(responses.map((r) => JSON.stringify(r))).size).toBe(1);
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
  f.setNow(stamp('12:00'));
  expect(
    await f.post(
      { ...requestBody, startAt: '2026-12-01T10:00:00+01:00' },
      'test-key',
      await f.listen(),
    ),
  ).toEqual(responses[0]);
  expect(await f.post({ ...requestBody, startAt: stamp('09:01') })).toMatchObject({
    status: 409,
    body: { code: 'idempotency_conflict', alternatives: [] },
  });
  expect((await f.post(requestBody, 'test-key', await f.listen(ids.D1, 'other'))).status).toBe(422);
});
it('racing unequal payloads bind a single hash', async () => {
  const r = await Promise.all([f.post(), f.post({ ...requestBody, startAt: stamp('13:00') })]);
  expect(r.map((v) => v.status).sort()).toEqual([201, 409]);
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
