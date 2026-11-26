import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { inspectReadme, quickstart, inspectClip } from '../../tools/delivery/submission.mjs';

const block =
  '<!-- quickstart -->\n```sh\nnpm ci && npm run build && node scripts/demo-observability.mjs --quickstart\n```';
const narrative =
  '## AI Collaboration Narrative\nFour confirmed defect rows and two scanner findings, plus seven survivors.';
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'submission-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it.each([
  ['broken file', narrative + '\n[x](gone.md)', /broken link target/],
  ['broken anchor', narrative + '\n[x](guide.md#wrong)', /missing anchor/],
  ['missing narrative', '## Notes', /AI Collaboration Narrative/],
  ['missing counters', '## AI Collaboration Narrative\nWe used AI.', /evidence counters/],
])('T9 rejects %s', (_, markdown, reason) => {
  writeFileSync(join(dir, 'guide.md'), '# Actual\n');
  expect(inspectReadme(dir, String(markdown))).toEqual(
    expect.arrayContaining([expect.stringMatching(reason as RegExp)]),
  );
});
it('T9 reads the executable marked block and refuses substituted commands', () => {
  expect(() => quickstart(block.replace('npm run build', 'npm run bogus'))).toThrow(/quickstart/);
  expect(quickstart(block)).toContain('npm run build');
});
it('T9 refuses an oversize file before decode', () => {
  const file = join(dir, 'big.mp4');
  writeFileSync(file, Buffer.alloc(8000001));
  expect(() => inspectClip(file)).toThrow(/8,000,000 bytes/);
});
it('T9 refuses an overlong decoded video', () => {
  const file = join(dir, 'long.mp4');
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=size=16x16:rate=1:duration=121',
    '-c:v',
    'libx264',
    file,
  ]);
  expect(() => inspectClip(file)).toThrow(/120 seconds/);
});

it('T9 static and submission jobs require the same pinned tool installer', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  for (const job of ['static', 'submission']) {
    const definition = workflow.split('  ' + job + ':\n')[1]?.split(/\n {2}[\w-]+:\n/)[0];
    expect(definition).toContain('bash tools/media/install-linux-ffmpeg.sh');
    expect(definition).not.toContain('apt-get');
  }
});

it('T9 rejects incorrect installer bytes before publishing either executable', () => {
  const curl = join(dir, 'curl');
  writeFileSync(curl, '#!/bin/sh\nprintf "altered release bytes" > bundle.tar.xz\n');
  chmodSync(curl, 0o700);
  const pathFile = join(dir, 'github-path');
  writeFileSync(pathFile, '');
  const run = spawnSync('bash', ['tools/media/install-linux-ffmpeg.sh'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: dir + ':' + process.env.PATH,
      RUNNER_TEMP: dir,
      RUNNER_OS: 'Linux',
      RUNNER_ARCH: 'X64',
      GITHUB_PATH: pathFile,
    },
  });
  expect(run.stderr).toContain('FFmpeg archive digest mismatch');
  expect(run.status).toBe(1);
  expect(readFileSync(pathFile, 'utf8')).toBe('');
});
