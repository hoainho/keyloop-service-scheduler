import net from 'node:net';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { ReadinessProbe } from '../../src/application/ports/readiness.js';

function probe(
  check: () => Promise<boolean>,
): ReadinessProbe & { check: ReturnType<typeof vi.fn> } {
  return { check: vi.fn(check) };
}

describe('app factory and liveness', () => {
  it('T0-02 factory builds isolated instances without sockets or DB access', async () => {
    const listen = vi.spyOn(net.Server.prototype, 'listen');
    const poolConnect = vi.spyOn(pg.Pool.prototype, 'connect');
    const clientConnect = vi.spyOn(pg.Client.prototype, 'connect');
    vi.resetModules();
    const { buildApp } = await import('../../src/app.js');
    const probeA = probe(async () => true);
    const probeB = probe(async () => true);
    const a = buildApp({ readiness: probeA });
    const b = buildApp({ readiness: probeB });
    let closedA = 0;
    let closedB = 0;
    a.addHook('onClose', async () => {
      closedA += 1;
    });
    b.addHook('onClose', async () => {
      closedB += 1;
    });
    try {
      expect(a === b, 'buildApp returned a shared instance').toBe(false);
      expect(a.server === b.server, 'instances share an http server').toBe(false);
      await a.ready();
      await b.ready();
      expect(a.server.listening).toBe(false);
      expect(b.server.listening).toBe(false);
      expect(listen).not.toHaveBeenCalled();
      expect(poolConnect).not.toHaveBeenCalled();
      expect(clientConnect).not.toHaveBeenCalled();
      expect(probeA.check).not.toHaveBeenCalled();
      expect(probeB.check).not.toHaveBeenCalled();

      await a.close();
      expect(closedA).toBe(1);
      expect(closedB).toBe(0);
      expect((await b.inject({ method: 'GET', url: '/unregistered' })).statusCode).toBe(404);
    } finally {
      await a.close();
      await b.close();
      vi.restoreAllMocks();
    }
  });

  it('T0-03 liveness is exactly 200 {"status":"ok"} and never touches the DB probe', async () => {
    const { buildApp } = await import('../../src/app.js');
    const rejecting = probe(async () => {
      throw new Error('database is down');
    });
    const app = buildApp({ readiness: rejecting });
    try {
      for (let i = 0; i < 3; i += 1) {
        const res = await app.inject({ method: 'GET', url: '/healthz' });
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toMatch(/^application\/json/);
        expect(res.body).toBe('{"status":"ok"}');
      }
      expect(rejecting.check).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('T0-03 liveness stays 200 while a hung probe is never consulted', async () => {
    const { buildApp } = await import('../../src/app.js');
    const hung = probe(() => new Promise<boolean>(() => undefined));
    const app = buildApp({ readiness: hung });
    try {
      const res = await app.inject({ method: 'GET', url: '/healthz' });
      expect(res.statusCode).toBe(200);
      expect(hung.check).toHaveBeenCalledTimes(0);
    } finally {
      await app.close();
    }
  });
});
