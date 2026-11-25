// Evidence capture: node tools/delivery/capture.mjs <output> -- <executable> [args...]
// Writes a provenance header, streams the child's stdout/stderr verbatim (after
// secret redaction), records the exact exit status and propagates it.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { describeImageMode } from '../../scripts/lib/images.mjs';
import { insideRoots } from './safe-path.mjs';

const SIGNAL_NUMBERS = new Map([
  ['SIGINT', 2],
  ['SIGKILL', 9],
  ['SIGTERM', 15],
]);
const SEED_SHA = '34be3edcf7c43738d84231f7f21223a6f288e0d2';

export function redactor(cwd, home) {
  const literal = [
    [cwd, '<repo>'],
    [home, '~'],
  ].filter(([from]) => from && from.length > 1);
  return (line) => {
    let out = line;
    for (const [from, to] of literal) out = out.split(from).join(to);
    out = out.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*):[^\s/@]+@/gi, '$1:***@');
    out = out.replace(/\/(?:private\/)?var\/folders\/\w+\/\w+\/T\//g, '<tmp>/');
    out = out.replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '***');
    out = out.replace(/(authorization:\s*(?:bearer|token)\s+)\S+/gi, '$1***');
    return out;
  };
}

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

function baseSha() {
  if (process.env.CAPTURE_BASE_SHA) return process.env.CAPTURE_BASE_SHA;
  for (const ref of ['origin/main', 'main']) {
    const mb = git(['merge-base', 'HEAD', ref]);
    if (/^[0-9a-f]{40}$/.test(mb)) return mb;
  }
  return SEED_SHA;
}

function version(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim().split('\n')[0] : 'unavailable';
}

function main() {
  const argv = process.argv.slice(2);
  const sep = argv.indexOf('--');
  const out = argv[0];
  const cmd = sep === -1 ? [] : argv.slice(sep + 1);
  if (!out || sep !== 1 || cmd.length === 0) {
    process.stderr.write(
      'usage: node tools/delivery/capture.mjs <output> -- <executable> [args...]\n',
    );
    process.exit(2);
  }

  const redact = redactor(process.cwd(), homedir());
  let target;
  try {
    // The repository by default; a caller that owns a scratch directory (a test's mkdtemp)
    // names it explicitly through KEYLOOP_CAPTURE_OWNED_ROOT.
    const owned = process.env.KEYLOOP_CAPTURE_OWNED_ROOT;
    target = owned ? insideRoots(out, [owned]) : insideRoots(out);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
  mkdirSync(dirname(target), { recursive: true });
  const file = createWriteStream(target);
  const dirty = git(['status', '--porcelain']).split('\n').filter(Boolean).length;
  const header = [
    `utc: ${new Date().toISOString()}`,
    `cwd: ${redact(process.cwd())}`,
    `base: ${baseSha()}`,
    `head: ${git(['rev-parse', 'HEAD']) || 'unknown'}${dirty > 0 ? ` (worktree dirty: ${dirty} changed paths)` : ' (worktree clean)'}`,
    `node: ${process.version}`,
    `npm: ${version('npm', ['--version'])}`,
    `docker: ${version('docker', ['--version'])}`,
  ];
  if (process.env.KEYLOOP_LOCAL_IMAGE_MODE) {
    try {
      header.push(describeImageMode(process.env));
    } catch (error) {
      header.push(`image mode: invalid (${error.message})`);
    }
  }
  header.push(`command: ${redact(cmd.join(' '))}`, '---');
  const emit = (text) => {
    file.write(text);
    process.stdout.write(text);
  };
  emit(`${header.join('\n')}\n`);

  const child = spawn(cmd[0], cmd.slice(1), { stdio: ['inherit', 'pipe', 'pipe'] });
  const channels = [
    { source: child.stdout, sink: process.stdout, pending: '' },
    { source: child.stderr, sink: process.stderr, pending: '' },
  ];
  for (const channel of channels) {
    channel.source.on('data', (chunk) => {
      channel.pending += chunk.toString('utf8');
      const lines = channel.pending.split('\n');
      channel.pending = lines.pop() ?? '';
      for (const line of lines) {
        const text = `${redact(line)}\n`;
        file.write(text);
        channel.sink.write(text);
      }
    });
  }

  const finish = (status, note) => {
    for (const channel of channels) {
      if (channel.pending) {
        const text = `${redact(channel.pending)}\n`;
        file.write(text);
        channel.sink.write(text);
      }
    }
    emit(`---\n${note ? `${note}\n` : ''}exit status: ${status}\n`);
    process.exitCode = status;
    file.end();
  };
  child.on('error', (error) => finish(127, `spawn error: ${error.code ?? error.message}`));
  child.on('close', (code, signal) => {
    if (signal) {
      const num = SIGNAL_NUMBERS.get(signal) ?? 1;
      finish(128 + num, `terminated by signal: ${signal}`);
    } else {
      finish(code ?? 1, '');
    }
  });
}

main();
