// Static contract validator. Usage:
//   node tools/delivery/check-bootstrap.mjs <criterion> [--fixture <name>] [--root <dir>]
//   node tools/delivery/check-bootstrap.mjs --self-test <criterion|all>
//   node tools/delivery/check-bootstrap.mjs all
// Fixtures are minimal temporary artifacts that violate exactly one rule; --self-test
// proves each validator both accepts its good fixture and rejects every bad one.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { insideRoots } from './safe-path.mjs';

const CRITERIA = [
  'runtime',
  'agents',
  'compose',
  'tooling',
  'commits',
  'semgrep',
  'exceptions',
  'security-rules',
  'codeql',
  'security-adr',
  'preload-plan',
  'delivery',
];

async function load(name) {
  return import(new URL(`./criteria/${name}.mjs`, import.meta.url));
}

function materialize(files) {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-fixture-'));
  for (const [path, content] of Object.entries(files)) {
    const full = insideRoots(join(dir, path), [dir]);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function report(name, errors) {
  if (errors.length === 0) {
    process.stdout.write(`check-bootstrap ${name}: OK\n`);
    return 0;
  }
  process.stdout.write(
    `check-bootstrap ${name}: FAILED\n${errors.map((e) => `  - ${e}`).join('\n')}\n`,
  );
  return 1;
}

async function run(name, { fixture, root }) {
  const mod = await load(name);
  if (!fixture) return report(name, await mod.validate(root ?? process.cwd()));
  const spec = Object.entries(mod.fixtures).find(([n]) => n === fixture)?.[1];
  if (!spec) {
    process.stderr.write(
      `unknown fixture ${fixture} for ${name}; available: ${Object.keys(mod.fixtures).join(', ')}\n`,
    );
    return 2;
  }
  const files = mod.good();
  spec.mutate(files);
  const dir = materialize(files);
  try {
    return report(`${name} --fixture ${fixture}`, await mod.validate(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function nested(args) {
  const r = spawnSync(process.execPath, [new URL(import.meta.url).pathname, ...args], {
    encoding: 'utf8',
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

async function selfTest(target) {
  const names = target === 'all' ? CRITERIA : [target];
  let failed = 0;
  for (const name of names) {
    const mod = await load(name);
    const dir = materialize(mod.good());
    try {
      const ok = nested([name, '--root', dir]);
      const pass = ok.status === 0;
      process.stdout.write(
        `self-test ${name} good fixture: nested exit ${ok.status} ${pass ? 'PASS' : 'FAIL'}\n`,
      );
      if (!pass) {
        failed += 1;
        process.stdout.write(ok.output);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    if (typeof mod.extraSelfTest === 'function') {
      for (const r of mod.extraSelfTest()) {
        process.stdout.write(
          `self-test ${name} ${r.name}: ${r.detail} ${r.pass ? 'PASS' : 'FAIL'}\n`,
        );
        if (!r.pass) failed += 1;
      }
    }
    for (const [fixture, spec] of Object.entries(mod.fixtures)) {
      const bad = nested([name, '--fixture', fixture]);
      const pass = bad.status === 1 && spec.expect.test(bad.output);
      process.stdout.write(
        `self-test ${name} --fixture ${fixture}: nested exit ${bad.status}, expected rule ${pass ? 'matched PASS' : 'NOT matched FAIL'}\n`,
      );
      if (!pass) {
        failed += 1;
        process.stdout.write(bad.output);
      }
    }
  }
  return failed === 0 ? 0 : 1;
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (flag) => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
  };
  if (argv[0] === '--self-test') return selfTest(argv[1] ?? 'all');
  const name = argv[0];
  if (name === 'all') {
    let status = 0;
    for (const c of CRITERIA) status = Math.max(status, await run(c, {}));
    return status;
  }
  if (!name || !CRITERIA.includes(name)) {
    process.stderr.write(
      `usage: check-bootstrap <${CRITERIA.join('|')}|all> [--fixture n] | --self-test <c|all>\n`,
    );
    return 2;
  }
  return run(name, { fixture: opt('--fixture'), root: opt('--root') });
}

process.exitCode = await main();
