import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { omissions } from './sql-omissions.mjs';
import { insideRoots } from './safe-path.mjs';

const args = process.argv.slice(2);
const cases =
  args.length === 1 && args[0] === '--all'
    ? [...omissions.keys()]
    : args.length === 2 && args[0] === '--case' && omissions.has(args[1])
      ? [args[1]]
      : [];
assert.ok(cases.length, 'Use --all or --case SQL-MUT-01 through SQL-MUT-10');
const evidence = insideRoots(resolve('reports/T8/sql'));
mkdirSync(evidence, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'keyloop-sql-'));
const local = (p) => insideRoots(join(scratch, p), [scratch]);
const read = (p) => readFileSync(p, 'utf8');

function test(name, control, stage) {
  const json = local('result.json');
  rmSync(json, { force: true });
  const log = insideRoots(join(evidence, name + '-' + stage + '.txt'));
  // Same Vitest command, test bytes, image and fixture for the omission and restoration.
  const command = [
    'node_modules/vitest/vitest.mjs',
    'run',
    'test/integration/' + control.test + '.test.ts',
    '-t',
    control.title,
    '--reporter=default',
    '--reporter=json',
    '--outputFile.json=' + json,
  ];
  const env = { ...process.env };
  delete env.KEYLOOP_T2_OMIT;
  if (stage === 'red' && !control.file) env.KEYLOOP_T2_OMIT = control.mutate;
  const captured = spawnSync(
    process.execPath,
    [
      'tools/delivery/capture.mjs',
      log,
      '--',
      'sh',
      '-ec',
      'cd "$1" && shift && exec "$@"',
      'sh',
      scratch,
      process.execPath,
      ...command,
    ],
    { env, stdio: 'inherit', timeout: 75000 },
  );
  const result = JSON.parse(read(json));
  assert.equal(result.numTotalTestSuites > 0, true);
  const results = result.testResults
    .flatMap((s) => s.assertionResults)
    .filter((a) => ['passed', 'failed'].includes(a.status));
  assert.equal(results.length, 1, 'exactly one selected assertion must execute');
  const [selected] = results;
  assert.ok(selected.fullName.includes(control.title));
  if (stage === 'red') {
    assert.equal(captured.status, 1);
    assert.equal(selected.status, 'failed');
    assert.ok(
      selected.failureMessages.some((m) => m.includes(control.diagnostic)),
      'unexpected red diagnostic: ' + selected.failureMessages.join('\n'),
    );
  } else {
    assert.equal(captured.status, 0);
    assert.equal(selected.status, 'passed');
  }
}
try {
  for (const path of [
    'src',
    'test',
    'scripts',
    'tools/images.json',
    'migrations',
    'seeds',
    'package.json',
    'tsconfig.json',
    'vitest.config.ts',
  ]) {
    const dest = local(path);
    cpSync(path, dest, { recursive: true });
  }
  symlinkSync(resolve('node_modules'), local('node_modules'), 'dir');
  for (const name of cases) {
    const control = omissions.get(name),
      path = control.file && local(control.file),
      original = path && read(path);
    if (path) writeFileSync(path, control.mutate(original));
    test(name, control, 'red');
    if (path) writeFileSync(path, original);
    test(name, control, 'green');
    console.log(name, 'intended assertion killed the omission and passed after restoration');
  }
  console.log('SQL omission controls:', cases.length, 'killed and restored');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
