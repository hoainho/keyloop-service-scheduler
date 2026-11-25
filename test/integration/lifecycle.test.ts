import { spawn, type ChildProcess } from 'node:child_process';
import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OwnedPostgres, urlFor, waitForSql } from '../helpers/pg-fixture.js';
import { TcpProxy } from '../helpers/tcp-proxy.js';

const run = promisify(execFile);
const SERVER_READINESS_APP = 'keyloop-readiness';

let db: OwnedPostgres;
let proxy: TcpProxy;
const children = new Set<ChildProcess>();

interface Started {
  child: ChildProcess;
  address: { host: string; port: number };
  stdout: () => string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null; at: number }>;
}

function launch(env: Record<string, string>): Started & { ready: Promise<void> } {
  const child = spawn(process.execPath, ['dist/server.js'], {
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  children.add(child);
  let out = '';
  let err = '';
  const started: Started = {
    child,
    address: { host: '', port: 0 },
    stdout: () => out + err,
    exited: new Promise((resolve) =>
      child.once('exit', (code, signal) => resolve({ code, signal, at: Date.now() })),
    ),
  };
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`no ready message; output: ${out}${err}`)),
      15_000,
    );
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      for (const line of out.split('\n')) {
        if (!line.startsWith('{')) continue;
        try {
          const msg = JSON.parse(line) as { event?: string; host?: string; port?: number };
          if (msg.event === 'ready' && msg.port !== undefined && msg.host !== undefined) {
            started.address = { host: msg.host, port: msg.port };
            clearTimeout(timer);
            resolve();
          }
        } catch {
          // partial line
        }
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(`exited before ready; output: ${out}${err}`));
    });
  });
  ready.catch(() => undefined);
  return Object.assign(started, { ready });
}

function killGroup(child: ChildProcess): void {
  if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

async function http(started: Started, path: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`http://127.0.0.1:${started.address.port}${path}`);
  return { status: res.status, body: await res.text() };
}

beforeAll(async () => {
  await run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
  db = await OwnedPostgres.start();
  proxy = await TcpProxy.start({ host: '127.0.0.1', port: await db.hostPort() });
  await waitForSql(urlFor('127.0.0.1', proxy.port));
});

afterEach(() => {
  for (const child of children) killGroup(child);
  children.clear();
});

afterAll(async () => {
  for (const child of children) killGroup(child);
  await proxy?.close();
  await db?.dispose();
});

describe('real executable lifecycle', () => {
  it('T0-07 refuses to start without DATABASE_URL and never prints a ready message', async () => {
    const s = launch({ PORT: '0' });
    const exit = await s.exited;
    expect(exit.code).toBe(1);
    expect(s.stdout()).toContain('DATABASE_URL is required');
    expect(s.stdout()).not.toContain('"event":"ready"');
  });

  it('T0-07 serves health/readiness on a PORT=0 address and drains both pools within 5 s', async () => {
    const url = urlFor('127.0.0.1', proxy.port);
    const s = launch({ DATABASE_URL: url, PORT: '0', HOST: '127.0.0.1' });
    await s.ready;
    expect(s.address.host).toBe('127.0.0.1');
    expect(s.address.port).toBeGreaterThan(0);

    const health = await http(s, '/healthz');
    expect(health).toEqual({ status: 200, body: '{"status":"ok"}' });
    const ready = await http(s, '/readyz');
    expect(ready).toEqual({ status: 200, body: '{"status":"ready"}' });
    expect(await db.sessionCount(SERVER_READINESS_APP)).toBe(1);
    expect(proxy.activeSockets).toBe(1);

    const signalledAt = Date.now();
    process.kill(s.child.pid as number, 'SIGTERM');
    const exit = await s.exited;
    expect(exit.code).toBe(0);
    expect(exit.at - signalledAt).toBeLessThan(5_000);
    expect(s.stdout()).toContain('"event":"shutdown_complete","ok":true');
    expect(await db.sessionCount(SERVER_READINESS_APP)).toBe(0);
    expect(proxy.activeSockets).toBe(0);
  });

  it('T0-07 an unfinished in-flight request never makes the process outlive the 5 s drain bound', async () => {
    const s = launch({ DATABASE_URL: urlFor('127.0.0.1', proxy.port), PORT: '0' });
    await s.ready;
    const socket = net.connect(s.address.port, '127.0.0.1');
    socket.on('error', () => undefined);
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    socket.write('GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n');
    await new Promise((resolve) => setTimeout(resolve, 100));

    const signalledAt = Date.now();
    process.kill(s.child.pid as number, 'SIGTERM');
    const exit = await Promise.race([
      s.exited,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('process hung past 6.5 s')), 6_500),
      ),
    ]);
    socket.destroy();
    expect(exit.at - signalledAt).toBeLessThanOrEqual(5_500);
    const ok = s.stdout().includes('"event":"shutdown_complete","ok":true');
    expect(exit.code).toBe(ok ? 0 : 1);
    expect(s.stdout()).toContain('"event":"shutdown_complete"');
    expect(await db.sessionCount(SERVER_READINESS_APP)).toBe(0);
  });
});
