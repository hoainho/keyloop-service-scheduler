// Shared conventions for the scanner wrappers.
//   exit 0  clean
//   exit 1  FINDINGS: the scanner ran and reported actual findings (IDs printed)
//   exit 2  usage error
//   exit 3  INFRASTRUCTURE: the scanner could not run to a trustworthy result (never clean)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { insideRoots } from '../safe-path.mjs';

export const EXIT = { CLEAN: 0, FINDINGS: 1, USAGE: 2, INFRA: 3 };
export const REPORT_DIR = 'reports/security';

export class InfraError extends Error {}

export function targetFrom(argv) {
  const i = argv.indexOf('--target');
  if (i === -1) return process.cwd();
  const value = argv[i + 1];
  if (!value) {
    process.stderr.write('usage: --target <dir>\n');
    process.exit(EXIT.USAGE);
  }
  return resolve(value);
}

export function write(path, content) {
  const target = insideRoots(path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

export function sha256(bufferOrString) {
  return createHash('sha256').update(bufferOrString).digest('hex');
}

export function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new InfraError(`${label}: cannot read/parse ${path}: ${error.message}`);
  }
}

export function exec(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: 600_000,
    ...options,
  });
  if (r.error)
    throw new InfraError(`${cmd}: failed to execute (${r.error.code ?? r.error.message})`);
  if (r.signal) throw new InfraError(`${cmd}: terminated by ${r.signal}`);
  return r;
}

/** Run a wrapper body; map thrown InfraError to the INFRASTRUCTURE exit class. */
export async function main(name, body) {
  try {
    const status = await body();
    process.exitCode = status;
  } catch (error) {
    if (error instanceof InfraError) {
      process.stdout.write(`INFRASTRUCTURE (${name}): ${redact(error.message)}\n`);
      process.exitCode = EXIT.INFRA;
    } else {
      process.stdout.write(
        `INFRASTRUCTURE (${name}): unexpected ${redact(String(error?.stack ?? error))}\n`,
      );
      process.exitCode = EXIT.INFRA;
    }
  }
}

export function redact(text) {
  return String(text)
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*):[^\s/@]+@/gi, '$1:***@')
    .replace(/(token|key|secret|password)=([^\s&]+)/gi, '$1=***')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '***');
}
