import { id } from './catalog.mjs';
import { SignJWT } from 'jose';

export async function seed(client, privateKey, { race, negative }) {
  const hours = Object.fromEntries(
    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [day, [[540, 1020]]]),
  );
  const resources = race ? 1 : 20;
  for (const tenant of [0, 1]) {
    const dealer = id(1, tenant),
      customer = id(2, tenant),
      service = id(4, tenant);
    await client.query("INSERT INTO dealerships VALUES($1,'Synthetic fixture','UTC',$2)", [
      dealer,
      hours,
    ]);
    await client.query("INSERT INTO customers VALUES($1,$2,'Fixture customer')", [
      customer,
      dealer,
    ]);
    await client.query("INSERT INTO service_types VALUES($1,$2,'30 minute service',30)", [
      service,
      dealer,
    ]);
    for (let n = 0; n < resources; n++) {
      await client.query('INSERT INTO bays VALUES($1,$2,$3)', [
        id(5, tenant, n),
        dealer,
        'Bay ' + n,
      ]);
      await client.query('INSERT INTO technicians VALUES($1,$2,$3)', [
        id(6, tenant, n),
        dealer,
        'Tech ' + n,
      ]);
      await client.query('INSERT INTO technician_skills VALUES($1,$2,$3)', [
        dealer,
        id(6, tenant, n),
        service,
      ]);
    }
    const vehicles = Array.from({ length: 1800 }, (_, n) => id(3, tenant, n));
    await client.query('INSERT INTO vehicles SELECT v,$1,$2,v::text FROM unnest($3::uuid[]) v', [
      dealer,
      customer,
      vehicles,
    ]);
  }
  if (negative) await client.query('DELETE FROM technician_skills');
  const tokens = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      new SignJWT({ dealershipId: id(1, i % 2) })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuer('keyloop-local-demo')
        .setAudience('keyloop-scheduler')
        .setSubject('t8-subject-' + i)
        .setNotBefore('0s')
        .setExpirationTime('30m')
        .sign(privateKey),
    ),
  );
  return { firstDay: new Date(Date.now() + 86400000).toISOString().slice(0, 10), tokens };
}
