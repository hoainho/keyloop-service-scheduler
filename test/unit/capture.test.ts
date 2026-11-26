import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const work = mkdtempSync(join(tmpdir(), 'keyloop-capture-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function capture(out: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['tools/delivery/capture.mjs', out, '--', ...args], {
    encoding: 'utf8',
    env: { ...process.env, KEYLOOP_CAPTURE_OWNED_ROOT: work, ...env },
  });
}

describe('capture wrapper', () => {
  it('T0-10 preserves the real child exit status and stderr', () => {
    const out = join(work, 'fail.txt');
    const r = capture(out, [
      process.execPath,
      '-e',
      "console.log('to-stdout'); console.error('boom-on-stderr'); process.exit(7)",
    ]);
    expect(r.status).toBe(7);
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('to-stdout');
    expect(text).toContain('boom-on-stderr');
    expect(text).toMatch(/^exit status: 7$/m);
  });

  it('T0-10 header has timestamp, cwd, SHAs, versions, full command and no secrets', () => {
    const out = join(work, 'ok.txt');
    const r = capture(
      out,
      [process.execPath, '-e', "console.log('postgres://app:hunter2@127.0.0.1:5432/db')"],
      { KEYLOOP_TEST_SECRET: 'super-secret-value' },
    );
    expect(r.status).toBe(0);
    const text = readFileSync(out, 'utf8');
    expect(text).toMatch(/^utc: \d{4}-\d\d-\d\dT[\d:.]+Z$/m);
    expect(text).toMatch(/^cwd: /m);
    expect(text).toMatch(/^base: [0-9a-f]{40}/m);
    expect(text).toMatch(/^head: [0-9a-f]{40}/m);
    expect(text).toMatch(/^node: v\d+\.\d+\.\d+$/m);
    expect(text).toMatch(/^command: .*-e /m);
    expect(text).toMatch(/^exit status: 0$/m);
    expect(text).not.toContain('hunter2');
    expect(text).toContain('postgres://app:***@127.0.0.1:5432/db');
    expect(text).not.toContain('super-secret-value');
    expect(text).not.toContain(process.cwd());
  });

  it('T0-10 redacts temp-directory host paths', () => {
    const out = join(work, 'tmp.txt');
    const r = capture(out, [
      process.execPath,
      '-e',
      "console.log('/private/var/folders/ab/cd1234_x/T/tmp.AbC/semgrep/app.js:5')",
    ]);
    expect(r.status).toBe(0);
    const text = readFileSync(out, 'utf8');
    expect(text).toContain('<tmp>/tmp.AbC/semgrep/app.js:5');
    expect(text).not.toContain('/var/folders');
  });

  it('T0-10 prints the alternate-image evidence header when that mode is selected', () => {
    const out = join(work, 'alt.txt');
    const r = capture(out, [process.execPath, '-e', '0'], {
      KEYLOOP_LOCAL_IMAGE_MODE: 'alternate-pg16',
      TESTCONTAINERS_RYUK_DISABLED: 'true',
      CI: '',
      GITHUB_ACTIONS: '',
    });
    expect(r.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('local alternate image, Ryuk off');
  });

  it('T0-10 rejects invocations without a command', () => {
    const r = capture(join(work, 'x.txt'), []);
    expect(r.status).toBe(2);
  });
});
