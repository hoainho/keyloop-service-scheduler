import { insideRoots } from './safe-path.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const release = 'k6-v2.4.0-macos-arm64';
const checksum = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
export function nativeK6(dir) {
  assert.equal(process.platform + '-' + process.arch, 'darwin-arm64', 'verified k6 platform');
  const archive = insideRoots(join(dir, 'k6.zip'), [dir]),
    bin = insideRoots(join(dir, 'k6'), [dir]);
  execFileSync(
    'curl',
    [
      '-qfsSL',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--max-time',
      '90',
      '-o',
      archive,
      'https://github.com/grafana/k6/releases/download/v2.4.0/' + release + '.zip',
    ],
    { timeout: 95000 },
  );
  assert.equal(
    checksum(archive),
    '5715745adf4e5ebc92965b26b7785e54e685a370466448cb587b383330a24f20',
  );
  writeFileSync(
    bin,
    execFileSync('unzip', ['-p', archive, release + '/k6'], { maxBuffer: 160 * 1024 * 1024 }),
  );
  assert.equal(checksum(bin), '4ba3769157ac5ef1fdb303fd9e11010458eb742da53d5a4d3d70e0ee709306ee');
  chmodSync(bin, 0o700);
  console.log(execFileSync(bin, ['version'], { encoding: 'utf8' }).trim());
  return bin;
}
