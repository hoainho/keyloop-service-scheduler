import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { insideRoots } from './safe-path.mjs';
import { checkReport, readDomainReport } from './domain-report.mjs';

const args = process.argv.slice(2);
if (args[0] === 'check' && args.length > 1) args.shift();
const weak = args.join(' ') === '--fixture weak-tests';
assert.ok(
  weak || ['run', 'check', 'endpoint', 'endpoint-restored'].includes(args.join(' ')),
  'expected run, check, endpoint or --fixture weak-tests',
);
const output = insideRoots(resolve('reports/T8/domain', weak ? 'weak' : 'full'));
if (args[0] === 'check') {
  checkReport(readDomainReport(output));
} else {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-domain-')),
    local = (p) => insideRoots(join(dir, p), [dir]);
  try {
    cpSync('src/domain', local('src/domain'), { recursive: true });
    mkdirSync(local('test/unit'), { recursive: true });
    for (const name of weak ? ['weak'] : ['allocation', 'availability'])
      cpSync(
        weak ? 'tools/mutation/weak.test.ts.fixture' : 'test/unit/' + name + '.test.ts',
        local('test/unit/' + name + '.test.ts'),
      );
    cpSync('tools/mutation/package.json', local('package.json'));
    symlinkSync(resolve('tools/mutation/node_modules'), local('node_modules'), 'dir');
    const pilot = JSON.parse(readFileSync('docs/evidence/T3/pilot-config.json', 'utf8'));
    const config = {
      ...pilot,
      mutate: ['src/domain/**/*.ts'],
      reporters: ['clear-text', 'json', 'html'],
      jsonReporter: { fileName: 'result/mutation.json' },
      htmlReporter: { fileName: 'result/mutation.html' },
    };
    writeFileSync(local('stryker.config.json'), JSON.stringify(config));
    const endpoint = args[0].startsWith('endpoint');
    if (args[0] === 'endpoint') {
      const file = local('src/domain/allocation.ts'),
        src = readFileSync(file, 'utf8');
      assert.equal(src.split('block.startNs < slot.endNs').length, 2);
      writeFileSync(file, src.replace('block.startNs < slot.endNs', 'block.startNs <= slot.endNs'));
    } else if (!endpoint) {
      mkdirSync(output, { recursive: true });
      for (const name of ['mutation.json', 'mutation.html'])
        rmSync(insideRoots(join(output, name)), { force: true });
    }
    const runner = endpoint ? 'vitest' : 'stryker',
      flags = endpoint
        ? ['run', 'test/unit/allocation.test.ts', '-t', 'half-open interval']
        : ['run'];
    const result = spawnSync(
      insideRoots(resolve('tools/mutation/node_modules/.bin', runner), [
        resolve('tools/mutation/node_modules'),
      ]),
      flags,
      {
        cwd: dir,
        stdio: 'inherit',
        timeout: 19 * 60000,
      },
    );
    assert.ok(
      !result.error && !result.signal && result.status !== null,
      'mutation process timed out or failed to launch',
    );
    if (!endpoint)
      for (const name of ['mutation.json', 'mutation.html']) {
        const generated = local('result/' + name);
        assert.ok(existsSync(generated), 'missing fresh ' + name);
        cpSync(generated, insideRoots(join(output, name)));
      }
    if (weak) {
      assert.equal(result.status, 1, 'weak suite must trip Stryker break threshold');
      checkReport(JSON.parse(readFileSync(join(output, 'mutation.json'), 'utf8')));
      throw new Error('weak suite unexpectedly accepted');
    }
    process.exitCode = result.status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
