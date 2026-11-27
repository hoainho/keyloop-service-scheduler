const base = new URL(process.env.API_URL);
if (
  base.protocol !== 'http:' ||
  base.hostname !== '127.0.0.1' ||
  !base.port ||
  base.username ||
  base.password
)
  throw new Error('Supply the owned loopback fixture API_URL');
const endpoint = new URL('/appointments', base);
const post = async (i) => {
  const vehicleId = 'fd000000-0000-4000-8000-' + String(i + 1).padStart(12, '0');
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5500),
    headers: {
      authorization: process.env.DEMO_AUTHORIZATION,
      'content-type': 'application/json',
      'idempotency-key': 'demo-' + i,
    },
    body: JSON.stringify({
      dealershipId: 'd1000000-0000-0000-0000-000000000001',
      customerId: 'c1100000-0000-0000-0000-000000000011',
      serviceTypeId: '51600000-0000-0000-0000-000000000060',
      vehicleId,
      startAt: '2026-12-01T09:00:00Z',
    }),
  });
  const body = await response.json();
  return { status: response.status, code: body.code };
};
const results = await Promise.all(Array.from({ length: 10 }, (_, i) => post(i)));
const created = results.filter((r) => r.status === 201).length;
const conflict = results.filter((r) => r.status === 409 && r.code === 'slot_unavailable').length;
console.log('POST /appointments | 09:00 UTC | one bay and one technician');
console.log('Concurrent requests:', results.length);
console.log('HTTP statuses:', results.map((r) => r.status).join('  '));
console.log('201 confirmed:', created);
console.log('409 slot_unavailable:', conflict);
if (created !== 1 || conflict !== 9) throw new Error('Unexpected race outcome');
