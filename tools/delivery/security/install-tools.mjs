// Installs the pinned scanner executables into the project-local, git-ignored .tools/.
// Nothing global is touched. Every artifact is verified against tools/delivery/security/tools.lock.json.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { insideRoots } from '../safe-path.mjs';
import { InfraError, exec, sha256 } from './lib.mjs';

const root = resolve(new URL('../../..', import.meta.url).pathname);
const lock = JSON.parse(
  readFileSync(join(root, 'tools/delivery/security/tools.lock.json'), 'utf8'),
);

async function download(url, attempts = 4) {
  let last = 'no attempt';
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      last = error.cause?.code ?? error.message;
      await new Promise((r) => setTimeout(r, 2_000 * i));
    }
  }
  throw new InfraError(
    `download failed after ${attempts} attempts (${last}): ${url.split('?')[0]}`,
  );
}

export async function ensureOsv() {
  const key = `${process.platform}-${process.arch}`;
  const artifact = new Map(Object.entries(lock['osv-scanner'].artifacts)).get(key);
  if (!artifact) throw new InfraError(`no pinned osv-scanner artifact for ${key}`);
  const dir = insideRoots(join(root, '.tools/osv-scanner', lock['osv-scanner'].version));
  const bin = join(dir, 'osv-scanner');
  if (existsSync(bin) && sha256(readFileSync(bin)) === artifact.sha256) return bin;
  mkdirSync(dir, { recursive: true });
  const data = await download(`${lock['osv-scanner'].release}/${artifact.file}`);
  const actual = sha256(data);
  if (actual !== artifact.sha256)
    throw new InfraError(
      `osv-scanner checksum mismatch: expected ${artifact.sha256}, got ${actual}`,
    );
  const tmp = `${bin}.part`;
  writeFileSync(tmp, data);
  chmodSync(tmp, 0o755);
  renameSync(tmp, bin);
  return bin;
}

export function ensureSemgrep() {
  const version = lock.semgrep.version;
  const venv = join(root, '.tools/semgrep', version, 'venv');
  const bin = join(venv, 'bin/semgrep');
  const check = () =>
    existsSync(bin) ? exec(bin, ['--version']).stdout.trim() === version : false;
  if (check()) return bin;
  mkdirSync(insideRoots(join(root, '.tools/semgrep', version)), { recursive: true });
  const py = process.env.PYTHON ?? 'python3';
  let r = exec(py, ['-m', 'venv', venv]);
  if (r.status !== 0) throw new InfraError(`python venv creation failed: ${r.stderr.slice(-300)}`);
  r = exec(join(venv, 'bin/pip'), [
    'install',
    '--disable-pip-version-check',
    '--require-hashes',
    '--only-binary',
    ':all:',
    '-r',
    join(root, lock.semgrep.requirements),
  ]);
  if (r.status !== 0)
    throw new InfraError(`pip install (hash-locked) failed: ${r.stderr.slice(-400)}`);
  if (!check()) throw new InfraError(`installed semgrep is not the pinned ${version}`);
  return bin;
}

export const pins = lock;

if (import.meta.url === `file://${process.argv[1]}`) {
  const which = process.argv[2] ?? 'all';
  try {
    if (which === 'all' || which === 'osv')
      process.stdout.write(`osv-scanner: ${await ensureOsv()}\n`);
    if (which === 'all' || which === 'semgrep')
      process.stdout.write(`semgrep: ${ensureSemgrep()}\n`);
  } catch (error) {
    process.stdout.write(`INFRASTRUCTURE (install-tools): ${error.message}\n`);
    process.exitCode = 3;
  }
}
