// Verifies layer boundaries on resolved TypeScript imports.
//   node tools/delivery/check-boundaries.mjs                       check ./src
//   node tools/delivery/check-boundaries.mjs --fixture <name>      check a temporary violating fixture
//   node tools/delivery/check-boundaries.mjs --self-test           good fixture passes, every violation kind is caught
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GOOD, VIOLATIONS, check } from './boundaries.mjs';
import { insideRoots } from './safe-path.mjs';

function materialize(files) {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-boundaries-'));
  for (const [path, content] of Object.entries(files)) {
    const full = insideRoots(join(dir, path), [dir]);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function report(label, errors) {
  process.stdout.write(`check-boundaries ${label}: ${errors.length === 0 ? 'OK' : 'FAILED'}\n`);
  for (const e of errors) process.stdout.write(`  - ${e}\n`);
  return errors.length === 0 ? 0 : 1;
}

function fixtureFiles(name) {
  if (name === 'domain-imports-adapter') {
    return Object.assign(
      {},
      GOOD,
      ...Object.values(VIOLATIONS).map((v, i) =>
        Object.fromEntries(
          Object.entries(v.files).map(([p, c]) => [
            p.replace('bad.ts', `bad${i}.ts`).replace('src/domain/index.ts', 'src/domain/index.ts'),
            c,
          ]),
        ),
      ),
    );
  }
  const v = Object.entries(VIOLATIONS).find(([n]) => n === name)?.[1];
  return v ? { ...GOOD, ...v.files } : undefined;
}

const argv = process.argv.slice(2);
if (argv[0] === '--self-test') {
  let failed = 0;
  const run = (label, files, expect, shouldFail) => {
    const dir = materialize(files);
    try {
      const errors = check(dir);
      const ok = shouldFail
        ? errors.length > 0 && errors.some((e) => expect.test(e))
        : errors.length === 0;
      process.stdout.write(
        `self-test ${label}: ${ok ? 'PASS' : 'FAIL'}${shouldFail ? ` (rejected with ${errors.length} error(s))` : ''}\n`,
      );
      if (!ok) {
        failed += 1;
        for (const e of errors) process.stdout.write(`  - ${e}\n`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  run(
    'valid layout (real calendar port/adapter, pure UTC domain, composition wiring)',
    GOOD,
    null,
    false,
  );
  for (const [name, v] of Object.entries(VIOLATIONS))
    run(name, { ...GOOD, ...v.files }, v.expect, true);
  process.exitCode = failed === 0 ? 0 : 1;
} else if (argv[0] === '--fixture') {
  const files = fixtureFiles(argv[1] ?? '');
  if (!files) {
    process.stderr.write(
      `unknown fixture; available: domain-imports-adapter, ${Object.keys(VIOLATIONS).join(', ')}\n`,
    );
    process.exitCode = 2;
  } else {
    const dir = materialize(files);
    try {
      process.exitCode = report(`--fixture ${argv[1]}`, check(dir));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
} else {
  process.exitCode = report('src', check(process.cwd()));
}
