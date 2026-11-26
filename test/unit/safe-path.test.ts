import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { insideRoots } from '../../tools/delivery/safe-path.mjs';
import { write } from '../../tools/delivery/security/lib.mjs';

const made: string[] = [];
const escapes: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-safe-path-'));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const file of escapes.splice(0)) rmSync(file, { force: true });
});

describe('evidence and report writers stay inside their owned root', () => {
  it('T0-F3 accepts a valid path inside the root, existing or not', () => {
    const root = scratch();
    expect(insideRoots(join(root, 'a', 'b', 'c.txt'), [root])).toBe(join(root, 'a', 'b', 'c.txt'));
    expect(insideRoots(join(root, 'x.txt'), [root])).toBe(join(root, 'x.txt'));
    expect(insideRoots(join(root), [root])).toBe(root);
  });

  it('T0-F3 rejects ../ escapes, absolute outside paths and prefix look-alikes', () => {
    const root = scratch();
    expect(() => insideRoots(join(root, '..', 'escape.txt'), [root])).toThrow(/outside/);
    expect(() => insideRoots(join(root, 'a', '..', '..', 'escape.txt'), [root])).toThrow(/outside/);
    expect(() => insideRoots(join(tmpdir(), 'elsewhere.txt'), [root])).toThrow(/outside/);
    expect(() => insideRoots(`${root}-sibling/x.txt`, [root])).toThrow(/outside/);
  });

  it('T0-F3 rejects writes that would escape through an existing parent symlink', () => {
    const root = scratch();
    const outside = scratch();
    symlinkSync(outside, join(root, 'link'));
    expect(() => insideRoots(join(root, 'link', 'new', 'dir', 'file.txt'), [root])).toThrow(
      /outside/,
    );
    expect(existsSync(join(outside, 'new'))).toBe(false);
  });

  it('T0-F3 fails closed on a dangling terminal symlink, even one pointing outside', () => {
    const root = scratch();
    const outside = scratch();
    const target = join(outside, 'not-yet-created.txt');
    symlinkSync(target, join(root, 'dangling.txt'));
    expect(() => insideRoots(join(root, 'dangling.txt'), [root])).toThrow(/symlink|ambiguous/);
    expect(existsSync(target)).toBe(false);
  });

  it('T0-F3 fails closed on a dangling parent symlink and on an unresolvable symlink loop', () => {
    const root = scratch();
    const outside = scratch();
    symlinkSync(join(outside, 'missing-dir'), join(root, 'parent'));
    expect(() => insideRoots(join(root, 'parent', 'new', 'file.txt'), [root])).toThrow(
      /symlink|ambiguous/,
    );
    symlinkSync(join(root, 'loop-b'), join(root, 'loop-a'));
    symlinkSync(join(root, 'loop-a'), join(root, 'loop-b'));
    expect(() => insideRoots(join(root, 'loop-a', 'file.txt'), [root])).toThrow(
      /symlink|ambiguous/,
    );
    expect(existsSync(join(outside, 'missing-dir'))).toBe(false);
  });

  it('T0-F3 the capture writer refuses a dangling symlink output without writing through it', () => {
    const outside = scratch();
    const target = join(outside, 'written-through.txt');
    const link = join('reports', `f3-dangling-${process.pid}`);
    mkdirSync('reports', { recursive: true });
    symlinkSync(target, link);
    try {
      const r = spawnSync(
        process.execPath,
        ['tools/delivery/capture.mjs', link, '--', process.execPath, '-e', '0'],
        { encoding: 'utf8' },
      );
      expect(r.status).not.toBe(0);
      expect(`${r.stdout}${r.stderr}`).toMatch(/symlink|ambiguous/);
      expect(existsSync(target)).toBe(false);
    } finally {
      rmSync(link, { force: true });
    }
  });

  it('T0-F3 resolves a symlinked root alias and accepts any one of several roots', () => {
    const real = scratch();
    const aliasParent = scratch();
    const alias = join(aliasParent, 'alias');
    symlinkSync(real, alias);
    expect(insideRoots(join(alias, 'f.txt'), [real])).toBe(join(alias, 'f.txt'));
    const other = scratch();
    expect(insideRoots(join(other, 'f.txt'), [real, other])).toBe(join(other, 'f.txt'));
  });

  it('T0-F3 the default root is the repository: reports/ is accepted, the parent is not', () => {
    expect(insideRoots('reports/ci/x.txt')).toBe(resolve('reports/ci/x.txt'));
    expect(() => insideRoots('../outside-the-repo.txt')).toThrow(/outside/);
  });

  it('T0-F3 the capture writer refuses an output path outside the repository', () => {
    const name = `keyloop-capture-escape-${process.pid}.txt`;
    const outside = resolve('..', name);
    escapes.push(outside);
    const r = spawnSync(
      process.execPath,
      ['tools/delivery/capture.mjs', join('..', name), '--', process.execPath, '-e', '0'],
      { encoding: 'utf8' },
    );
    expect(existsSync(outside)).toBe(false);
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/outside/);
  });

  it('T0-F3 the scanner report writer refuses a path outside the repository', () => {
    const name = `keyloop-report-escape-${process.pid}.txt`;
    const outside = resolve('..', name);
    escapes.push(outside);
    expect(() => write(join('..', name), 'x')).toThrow(/outside/);
    expect(existsSync(outside)).toBe(false);
    const inside = join('reports', 'f3-write-check', 'ok.txt');
    escapes.push(resolve(inside));
    write(inside, 'ok');
    expect(existsSync(inside)).toBe(true);
    rmSync(join('reports', 'f3-write-check'), { recursive: true, force: true });
  });

  it('T0-F3 the fixture generator only writes inside its own output directory', () => {
    const out = scratch();
    mkdirSync(join(out, 'pre'), { recursive: true });
    writeFileSync(join(out, 'pre', 'marker'), 'x');
    const r = spawnSync(
      process.execPath,
      ['tools/delivery/security/create-fixtures.mjs', '--output', join(out, 'fixtures')],
      { encoding: 'utf8', timeout: 120_000 },
    );
    expect(r.status).toBe(0);
    expect(existsSync(join(out, 'fixtures', 'semgrep', 'app.js'))).toBe(true);
  }, 150_000);
});
