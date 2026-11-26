import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The Compose smoke runs against an intercepted `docker` executable (first on PATH) and a tiny
// in-process fake PostgreSQL, so the SUCCESSFUL path (up, SQL, stop, start, SQL, teardown) is
// asserted command by command. No real or foreign Docker resource is created or removed.
const made: string[] = [];
const servers: Server[] = [];
const sockets: Socket[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) if (c.exitCode === null) c.kill('SIGKILL');
  for (const s of sockets.splice(0)) s.destroy();
  for (const s of servers.splice(0)) s.close();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const cstr = (text: string): Buffer => Buffer.concat([Buffer.from(text), Buffer.from([0])]);
function message(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const ready = (): Buffer => message('Z', Buffer.from('I'));
function rowResult(columns: string[], values: string[]): Buffer {
  const count = Buffer.alloc(2);
  count.writeInt16BE(columns.length);
  const fields = columns.map((name) => {
    const tail = Buffer.alloc(18);
    tail.writeInt16BE(0, 4); // column attribute number
    tail.writeInt32BE(name === 'value' ? 23 : 25, 6); // int4 for SELECT 1, text otherwise
    tail.writeInt16BE(-1, 10);
    return Buffer.concat([cstr(name), tail]);
  });
  const cells = values.map((value) => {
    const len = Buffer.alloc(4);
    len.writeInt32BE(Buffer.byteLength(value));
    return Buffer.concat([len, Buffer.from(value)]);
  });
  const dataCount = Buffer.alloc(2);
  dataCount.writeInt16BE(values.length);
  return Buffer.concat([
    message('T', Buffer.concat([count, ...fields])),
    message('D', Buffer.concat([dataCount, ...cells])),
    message('C', cstr('SELECT 1')),
  ]);
}
function answer(query: string): Buffer {
  if (/server_version/i.test(query)) return rowResult(['server_version'], ['16.0']);
  if (/smoke_marker/i.test(query) && /^select/i.test(query))
    return rowResult(['id', 'note'], ['1', 'survives stop/start']);
  if (/^select 1/i.test(query)) return rowResult(['value', 'version'], ['1', 'fake 16']);
  return message('C', cstr('OK'));
}

async function fakePostgres(): Promise<number> {
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    let buffer = Buffer.alloc(0);
    let started = false;
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (!started) {
          if (buffer.length < 4) return;
          const len = buffer.readInt32BE(0);
          if (buffer.length < len) return;
          buffer = buffer.subarray(len);
          started = true;
          socket.write(Buffer.concat([message('R', Buffer.alloc(4)), ready()]));
          continue;
        }
        if (buffer.length < 5) return;
        const len = buffer.readInt32BE(1);
        if (buffer.length < len + 1) return;
        const type = String.fromCharCode(buffer[0] as number);
        const body = buffer.subarray(5, len + 1);
        buffer = buffer.subarray(len + 1);
        if (type === 'Q')
          socket.write(Buffer.concat([answer(body.toString().replace(/\0$/, '')), ready()]));
        if (type === 'X') socket.end();
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

// MODE: ok | mismatch (service container carries another owner) | ambiguous | absent
const FAKE_DOCKER = `#!${process.execPath}
const fs = require('node:fs');
const dir = process.env.FAKE_DOCKER_DIR;
const mode = process.env.FAKE_MODE;
const args = process.argv.slice(2);
fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify(args) + '\\n');
const has = (x) => args.includes(x);
const arg = (prefix) => args.find((a) => a.startsWith(prefix));
const removed = () => { try { return JSON.parse(fs.readFileSync(dir + '/removed.json', 'utf8')); } catch { return []; } };
const out = (ids) => process.stdout.write(ids.filter((i) => !removed().includes(i)).join('\\n') + '\\n');
const ownerFilter = arg('label=keyloop.owner=');
if (ownerFilter) fs.writeFileSync(dir + '/owner', ownerFilter.slice('label=keyloop.owner='.length));
const owner = () => fs.readFileSync(dir + '/owner', 'utf8');
const last = args[args.length - 1];
const SERVICE = 'cccccccccccc';
if (args[0] === 'compose') {
  if (has('port')) { process.stdout.write('127.0.0.1:' + process.env.FAKE_PG_PORT + '\\n'); process.exit(0); }
  if (has('logs')) { process.stdout.write('fake db log\\n'); process.exit(0); }
  process.exit(0);
}
if (args[0] === 'ps') {
  if (arg('label=com.docker.compose.service=')) {
    if (mode === 'absent') return out([]);
    return out(mode === 'ambiguous' ? ['aaaaaaaaaaaa', 'bbbbbbbbbbbb'] : ['aaaaaaaaaaaa']);
  }
  return out(['aaaaaaaaaaaa']);
}
if (args[0] === 'volume' && args[1] === 'ls') return out(['vol_mine']);
if (args[0] === 'network' && args[1] === 'ls') return out(['dddddddddddd']);
if (has('inspect')) {
  if (last === 'aaaaaaaaaaaa' && mode === 'mismatch') { process.stdout.write('someone-else\\n'); process.exit(0); }
  if (['aaaaaaaaaaaa', 'vol_mine', 'dddddddddddd'].includes(last)) { process.stdout.write(owner() + '\\n'); process.exit(0); }
  if (last === 'bbbbbbbbbbbb') { process.stdout.write(owner() + '\\n'); process.exit(0); }
  process.stderr.write('No such object\\n'); process.exit(1);
}
if (has('rm')) fs.writeFileSync(dir + '/removed.json', JSON.stringify([...removed(), last]));
process.exit(0);
`;

async function run(
  mode: string,
): Promise<{ calls: string[][]; output: string; status: number | null }> {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-fake-docker-'));
  made.push(dir);
  writeFileSync(join(dir, 'docker'), FAKE_DOCKER);
  chmodSync(join(dir, 'docker'), 0o755);
  const port = await fakePostgres();
  const child = spawn(process.execPath, ['scripts/smoke-t0.mjs', '--compose'], {
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      FAKE_DOCKER_DIR: dir,
      FAKE_MODE: mode,
      FAKE_PG_PORT: String(port),
    },
  });
  children.push(child);
  let output = '';
  child.stdout.on('data', (c) => (output += c));
  child.stderr.on('data', (c) => (output += c));
  const status = await new Promise<number | null>((resolve) => child.once('exit', resolve));
  const calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
  return { calls, output, status };
}

const isInspectOf = (call: string[], id: string): boolean =>
  call.includes('inspect') && call[call.length - 1] === id;
const lifecycle = (calls: string[][], verb: 'stop' | 'start'): string[][] =>
  calls.filter((c) => c[0] === verb || (c[0] === 'compose' && c.includes(verb)));

describe('Compose stop/start act on the verified service container by exact ID', () => {
  it('T0-OWN the successful path stops and starts the resolved service container ID, verified immediately before each', async () => {
    const { calls, output, status } = await run('ok');
    expect(output).toContain('smoke:t0 --compose OK');
    expect(status).toBe(0);
    // lifecycle operations are plain `docker stop|start <exact id>`, never service-scoped compose
    expect(lifecycle(calls, 'stop')).toEqual([['stop', 'aaaaaaaaaaaa']]);
    expect(lifecycle(calls, 'start')).toEqual([['start', 'aaaaaaaaaaaa']]);
    // the service container was looked up including stopped ones, by project and service
    const lookup = calls.find(
      (c) => c[0] === 'ps' && c.some((a) => a.startsWith('label=com.docker.compose.service=')),
    );
    expect(lookup).toEqual(expect.arrayContaining(['-a']));
    for (const verb of ['stop', 'start']) {
      const at = calls.findIndex((c) => c[0] === verb);
      expect(isInspectOf(calls[at - 1] as string[], 'aaaaaaaaaaaa'), `${verb} re-verified`).toBe(
        true,
      );
    }
    // guarded per-resource removal still holds and no blanket compose down / prune
    expect(calls.some((c) => c[0] === 'compose' && c.includes('down'))).toBe(false);
    expect(calls.some((c) => c.includes('prune'))).toBe(false);
    const removed = calls.filter((c) => c.includes('rm')).map((c) => c[c.length - 1]);
    expect(removed).toEqual(['aaaaaaaaaaaa', 'vol_mine', 'dddddddddddd']);
  }, 60_000);

  for (const mode of ['mismatch', 'ambiguous', 'absent']) {
    it(`T0-OWN a ${mode} service container fails closed: no stop or start is issued`, async () => {
      const { calls, output, status } = await run(mode);
      expect(status).toBe(1);
      expect(output).toMatch(/refusing .*stop\/start/);
      expect(lifecycle(calls, 'stop')).toEqual([]);
      expect(lifecycle(calls, 'start')).toEqual([]);
      expect(calls.some((c) => c[0] === 'compose' && c.includes('down'))).toBe(false);
      if (mode === 'mismatch') {
        const removed = calls.filter((c) => c.includes('rm')).map((c) => c[c.length - 1]);
        expect(removed).not.toContain('aaaaaaaaaaaa');
      }
    }, 60_000);
  }
});
