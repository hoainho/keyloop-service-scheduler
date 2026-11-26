import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The Compose smoke runs against an intercepted `docker` executable placed first on PATH, so no
// real (or foreign) Docker resource is created or removed by these controls. The fake lists one
// owned, one wrong-label and one unverifiable resource per kind and records every call.
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FAKE_DOCKER = `#!${process.execPath}
const fs = require('node:fs');
const dir = process.env.FAKE_DOCKER_DIR;
const args = process.argv.slice(2);
fs.appendFileSync(dir + '/calls.jsonl', JSON.stringify(args) + '\\n');
const has = (...xs) => xs.every((x) => args.includes(x));
const filter = args.find((a) => a.startsWith('label=keyloop.owner='));
if (filter) fs.writeFileSync(dir + '/owner', filter.slice('label=keyloop.owner='.length));
const owner = () => fs.readFileSync(dir + '/owner', 'utf8');
const last = args[args.length - 1];
if (args[0] === 'compose') {
  if (has('port')) { process.stdout.write('127.0.0.1:1\\n'); process.exit(0); }
  if (has('logs')) { process.stdout.write('fake db log\\n'); process.exit(0); }
  process.exit(0);
}
if (filter) {
  const ids = { ps: 'aaaaaaaaaaaa\\nbbbbbbbbbbbb\\ncccccccccccc', volume: 'vol_mine\\nvol_foreign\\nvol_unverifiable', network: 'dddddddddddd\\neeeeeeeeeeee\\nffffffffffff' };
  process.stdout.write(ids[args[0] === 'ps' ? 'ps' : args[0]] + '\\n');
  process.exit(0);
}
if (args.includes('inspect')) {
  if (['aaaaaaaaaaaa', 'vol_mine', 'dddddddddddd'].includes(last)) { process.stdout.write(owner() + '\\n'); process.exit(0); }
  if (['bbbbbbbbbbbb', 'vol_foreign', 'eeeeeeeeeeee'].includes(last)) { process.stdout.write('someone-else\\n'); process.exit(0); }
  process.stderr.write('No such object\\n'); process.exit(1);
}
process.exit(0);
`;

function runSmokeAgainstFakeDocker(): { calls: string[][]; output: string; status: number | null } {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-fake-docker-'));
  made.push(dir);
  writeFileSync(join(dir, 'docker'), FAKE_DOCKER);
  chmodSync(join(dir, 'docker'), 0o755);
  const r = spawnSync(process.execPath, ['scripts/smoke-t0.mjs', '--compose'], {
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      FAKE_DOCKER_DIR: dir,
      KEYLOOP_SETUP_BUDGET_MS: '800',
    },
  });
  const calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
  return { calls, output: `${r.stdout}${r.stderr}`, status: r.status };
}

describe('Compose teardown is guarded per resource and never a blanket down', () => {
  it('T0-OWN failure cleanup removes only exact-ID resources whose inspected label matches, never runs compose down', () => {
    const { calls, output, status } = runSmokeAgainstFakeDocker();
    expect(output).toMatch(/setup budget exhausted|not SQL-ready/);
    expect(status).toBe(1);
    expect(calls.some((c) => c[0] === 'compose' && c.includes('down'))).toBe(false);
    expect(calls.some((c) => c.includes('prune'))).toBe(false);

    const removals = calls.filter((c) => c.includes('rm'));
    const removed = removals.map((c) => c[c.length - 1]);
    expect(removed).toEqual(expect.arrayContaining(['aaaaaaaaaaaa', 'vol_mine', 'dddddddddddd']));
    for (const foreign of [
      'bbbbbbbbbbbb',
      'cccccccccccc',
      'vol_foreign',
      'vol_unverifiable',
      'eeeeeeeeeeee',
      'ffffffffffff',
    ]) {
      expect(removed, `${foreign} must not be removed`).not.toContain(foreign);
    }
    // every removal is preceded by an inspect of the same ID (label verified before deleting)
    for (const removal of removals) {
      const id = removal[removal.length - 1];
      const at = calls.indexOf(removal);
      const inspected = calls.slice(0, at).some((c) => c.includes('inspect') && c.at(-1) === id);
      expect(inspected, `${id} inspected before removal`).toBe(true);
    }
  });
});
