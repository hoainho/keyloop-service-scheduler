import { jwtEnv, bearer } from '../helpers/jwt-fixture.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';

const f = bookingFixture();

async function withServer(work: (url: string, pid: number) => Promise<void>) {
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      PATH: process.env.PATH,
      ...jwtEnv,
      DATABASE_URL: f.db.url,
      PORT: '0',
      HOST: '127.0.0.1',
      LOG_LEVEL: 'silent',
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const exited = once(server, 'exit');
  const lines = createInterface({ input: server.stdout });
  // Kill only this recorded child if it never initializes or shuts down.
  const timeout = setTimeout(() => server.kill('SIGKILL'), 12_000);
  try {
    for await (const line of lines) {
      const record = JSON.parse(line) as { event?: string; port?: number };
      if (record.event === 'ready' && record.port && server.pid) {
        await work('http://127.0.0.1:' + record.port, server.pid);
        return;
      }
    }
    throw new Error('server exited before readiness');
  } finally {
    lines.close();
    server.kill('SIGTERM');
    const [code] = await exited;
    clearTimeout(timeout);
    expect(code).toBe(0);
  }
}

it('replays the stored response in a new process after the first client disconnected before commit', async () => {
  const body = { ...requestBody, startAt: '2099-12-01T10:00:00Z' };
  const key = 'lost-response';
  await f.db.c.query(`CREATE FUNCTION hold_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(9561); RETURN NEW; END $$;
    CREATE TRIGGER held BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION hold_delivery();
    SELECT pg_advisory_lock(9561)`);
  let firstPid: number | undefined;
  await withServer(async (url, pid) => {
    firstPid = pid;
    const req = request(url + '/appointments', {
      method: 'POST',
      headers: {
        authorization: bearer(),
        'content-type': 'application/json',
        'idempotency-key': key,
      },
    });
    const reset = once(req, 'error');
    req.end(JSON.stringify(body));
    try {
      await expect
        .poll(
          async () =>
            (
              await f.db.c.query(
                "SELECT pid FROM pg_stat_activity WHERE application_name='keyloop-app' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
              )
            ).rowCount,
          { timeout: 1200, interval: 10 },
        )
        .toBe(1);
    } finally {
      req.destroy(new Error('discard response'));
      await reset;
      await f.db.c.query('SELECT pg_advisory_unlock(9561)');
    }
    await expect.poll(f.counts).toEqual({ appointments: 1, events: 1, keys: 1 });
  });
  const {
    rows: [receipt],
  } = await f.db.c.query('SELECT response,location FROM idempotency_keys');
  await withServer(async (url, pid) => {
    expect(pid).not.toBe(firstPid);
    const replay = await f.post(
      { ...body, vehicleId: body.vehicleId.toUpperCase(), startAt: '2099-12-01T12:00:00+02:00' },
      key,
      url,
    );
    expect(replay).toMatchObject({
      status: 201,
      location: receipt.location,
      body: receipt.response,
    });
    expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
  });
});
