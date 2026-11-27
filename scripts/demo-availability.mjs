const source = new URL(process.env.API_URL);
if (
  source.protocol !== 'http:' ||
  source.hostname !== '127.0.0.1' ||
  !source.port ||
  source.username ||
  source.password
)
  throw new Error('Supply the owned loopback fixture API_URL');

const scenarios = new Map([
  ['oil', ['51600000-0000-0000-0000-000000000060', '2026-12-01']],
  ['inspection', ['51300000-0000-0000-0000-000000000030', '2026-12-01']],
  ['saturday', ['51600000-0000-0000-0000-000000000060', '2026-12-05']],
]);
const scenario = scenarios.get(process.argv[2]);
if (!scenario) throw new Error('Choose oil, inspection or saturday');
const [serviceTypeId, date] = scenario;
const endpoint = new URL('/dealerships/d1000000-0000-0000-0000-000000000001/availability', source);
endpoint.searchParams.set('serviceTypeId', serviceTypeId);
endpoint.searchParams.set('date', date);
const response = await fetch(endpoint, {
  headers: { authorization: process.env.DEMO_AUTHORIZATION },
  redirect: 'error',
  signal: AbortSignal.timeout(5500),
});
console.log('GET', endpoint.pathname);
console.log(endpoint.searchParams.toString());
console.log('HTTP', response.status);
if (!response.ok) throw new Error('GET failed');
const { timeZone, slots } = await response.json();
console.log(timeZone + ' | ' + slots.length + ' slots');
if (slots.length) console.log('Earliest:', slots[0].startAt, 'to', slots[0].endAt);
else console.log('Closed day');
