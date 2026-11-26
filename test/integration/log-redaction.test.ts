import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { jwtEnv, bearer } from '../helpers/jwt-fixture.js';
const f = bookingFixture();
it('SECRET-CANARIES scrubs actual Pino and HTTP errors at the production entry point', async () => {
  const canary = 'T6-private-canary';
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: f.db.url,
      PORT: '0',
      HOST: '127.0.0.1',
      LOG_LEVEL: 'info',
      ...jwtEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let logs = '',
    errors = '';
  child.stdout.on('data', (data) => {
    logs += data;
  });
  child.stderr.on('data', (data) => {
    logs += data;
  });
  const lines = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill('SIGKILL'), 20000);
  try {
    let base = '';
    for await (const line of lines) {
      const record = JSON.parse(line);
      if (record.event === 'ready') {
        base = 'http://127.0.0.1:' + record.port;
        break;
      }
    }
    expect(base).toBeTruthy();
    const auth = bearer({ sub: canary });
    const headers = {
      authorization: auth,
      cookie: canary,
      'x-request-id': canary,
      'idempotency-key': canary,
      'content-type': 'application/json',
    };
    const anonymous = await fetch(base + '/appointments?canary=' + canary);
    expect(anonymous.status).toBe(401);
    for (const [code, sql] of [
      [
        '23503',
        "INSERT INTO bays(id,dealership_id,label) VALUES(gen_random_uuid(),gen_random_uuid(),'T6-private-canary')",
      ],
      [
        '23514',
        "INSERT INTO service_types(id,dealership_id,name,minutes) VALUES(gen_random_uuid(),NEW.dealership_id,'T6-private-canary',-1)",
      ],
      ['23P01', "INSERT INTO canary_guard VALUES ('[1,3)'::int4range)"],
    ] as const) {
      // A real exclusion is already enforced on appointments. Use a separate guard table
      // for this control so generated appointment columns never mask the SQLSTATE.
      const statement = sql;
      if (code === '23P01')
        await f.db.c.query(
          "CREATE TABLE canary_guard(r int4range, EXCLUDE USING gist (r WITH &&)); INSERT INTO canary_guard VALUES ('[1,2)')",
        );
      await expect(
        f.db.c.query(
          statement.replaceAll('NEW.dealership_id', "'d1000000-0000-0000-0000-000000000001'::uuid"),
        ),
      ).rejects.toMatchObject({ code });
      await f.db.c.query(
        'CREATE OR REPLACE FUNCTION canary_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ' +
          statement +
          '; RETURN NEW; END $$',
      );
      await f.db.c.query(
        'CREATE TRIGGER canary_failure AFTER INSERT ON appointments FOR EACH ROW EXECUTE FUNCTION canary_reject()',
      );
      const r = await fetch(base + '/appointments', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...requestBody, startAt: '2099-12-01T09:00:00Z' }),
      });
      expect(r.status).toBeGreaterThanOrEqual(500);
      const error = (await r.json()) as { requestId: string };
      expect(error.requestId).toMatch(/^[a-f0-9-]{36}$/);
      errors += JSON.stringify(error);
      await f.db.c.query('DROP TRIGGER canary_failure ON appointments');
    }
    const malformedBody = await fetch(base + '/appointments', {
      method: 'POST',
      headers,
      body: '{"private":"' + canary + '",',
    });
    expect(malformedBody.status).toBe(400);
    errors += await malformedBody.text();
    const malformedPath = await fetch(base + '/' + canary + '/%zz', { headers });
    expect(malformedPath.status).toBe(400);
    errors += await malformedPath.text();
    const missing = await fetch(base + '/' + canary, { headers });
    errors += await missing.text();
    expect(logs).toContain('request completed');
    expect(logs + errors).not.toContain(canary);
    expect(logs + errors).not.toContain(auth.slice(7));
    expect(logs + errors).not.toMatch(/INSERT INTO|Key \(.*\)=|postgres:\/\//i);
  } finally {
    lines.close();
    child.kill('SIGTERM');
    await exited;
    clearTimeout(timeout);
  }
});
