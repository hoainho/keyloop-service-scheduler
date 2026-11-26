import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { boundedSetup, createSetupBudget } from '../../scripts/lib/setup-budget.mjs';
import { waitForSql } from '../../scripts/lib/wait-sql.mjs';

// A real loopback socket that accepts and never answers: a stalled SQL server. No Docker needed.
const TOLERANCE_MS = 150;
const servers: Server[] = [];
const sockets: Socket[] = [];
afterEach(() => {
  for (const s of sockets.splice(0)) s.destroy();
  for (const s of servers.splice(0)) s.close();
});

async function stalledServer(): Promise<{ url: string; closedConnections: () => number }> {
  let closed = 0;
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.resume(); // read (and discard) so the peer's close is observed
    socket.on('close', () => {
      closed += 1;
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { url: `postgres://u:p@127.0.0.1:${port}/db`, closedConnections: () => closed };
}

describe('the final SQL attempt respects the shared absolute deadline', () => {
  it('T0-F1 a partial last attempt ends at the remaining time, not a full 500 ms, and closes its client', async () => {
    const stalled = await stalledServer();
    const remaining = 120;
    const begun = Date.now();
    await expect(waitForSql(stalled.url, { totalMs: remaining })).rejects.toThrow(/not SQL-ready/);
    const elapsed = Date.now() - begun;
    expect(elapsed).toBeLessThanOrEqual(remaining + TOLERANCE_MS);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stalled.closedConnections()).toBeGreaterThanOrEqual(1);
  });

  it('T0-F1 backoff never sleeps past the deadline when less than 100 ms remains', async () => {
    const stalled = await stalledServer();
    const begun = Date.now();
    // attempt 1 uses 100 ms of a 130 ms window; a 400 ms backoff must be cut to the remaining 30 ms
    await expect(
      waitForSql(stalled.url, { totalMs: 130, attemptMs: 100, backoffMs: 400 }),
    ).rejects.toThrow(/not SQL-ready/);
    expect(Date.now() - begun).toBeLessThanOrEqual(130 + TOLERANCE_MS);
  });

  it('T0-F1 setup fails at the deadline, then diagnostics and cleanup run in their own time', async () => {
    const stalled = await stalledServer();
    const total = 300;
    const budget = createSetupBudget(total);
    const begun = Date.now();
    let cleanupStartedAt = 0;
    let cleanupFinishedAt = 0;
    const logs: string[] = [];
    await expect(
      boundedSetup({
        budget,
        start: async () => 'handle',
        waitReady: async (_handle, { totalMs }) => {
          await waitForSql(stalled.url, { totalMs });
        },
        diagnostics: async () => 'db log line',
        cleanup: async () => {
          cleanupStartedAt = Date.now();
          await new Promise((resolve) => setTimeout(resolve, 250));
          cleanupFinishedAt = Date.now();
        },
        log: (m) => logs.push(m),
      }),
    ).rejects.toThrow(/setup budget exhausted|not SQL-ready/);
    expect(cleanupStartedAt - begun).toBeLessThanOrEqual(total + TOLERANCE_MS);
    expect(cleanupFinishedAt - cleanupStartedAt).toBeGreaterThanOrEqual(240);
    expect(logs.join('\n')).toContain('db log line');
  });

  it('T0-F1 a waitReady that ignores its own deadline is still cut off by the budget', async () => {
    const budget = createSetupBudget(200);
    const begun = Date.now();
    await expect(
      boundedSetup({
        budget,
        start: async () => 'handle',
        waitReady: () => new Promise(() => undefined),
        log: () => undefined,
      }),
    ).rejects.toThrow(/setup budget exhausted/);
    expect(Date.now() - begun).toBeLessThanOrEqual(200 + TOLERANCE_MS);
  }, 5_000);
});
