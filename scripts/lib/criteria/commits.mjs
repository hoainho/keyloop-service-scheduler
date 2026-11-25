import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { has } from './util.mjs';

const ACCEPT = [
  'chore: bootstrap scheduler',
  'feat(health): add readiness probe\nbounded by a 500 ms deadline',
];
const REJECT = [
  ['non-conventional subject', 'update stuff'],
  [
    'Co-Authored-By trailer',
    'chore: bootstrap scheduler\n\nCo-Authored-By: Someone <someone@example.com>',
  ],
  ['AI attribution trailer', 'chore: bootstrap scheduler\nGenerated with Claude Code'],
  ['three-line message', 'chore: bootstrap scheduler\nsecond line\nthird line'],
  ['empty subject', 'chore: '],
];

function lint(work, message) {
  const r = spawnSync(
    join(process.cwd(), 'node_modules/.bin/commitlint'),
    ['--config', 'commitlint.config.cjs'],
    {
      cwd: work,
      input: message,
      encoding: 'utf8',
    },
  );
  return { status: r.status, output: `${r.stdout}${r.stderr}`.trim() };
}

/** T0-13: runs the real local commitlint with the repository config. */
export function validate(root) {
  const errors = [];
  if (!has(root, 'commitlint.config.cjs')) {
    errors.push('missing required file: commitlint.config.cjs');
    return errors;
  }
  const work = mkdtempSync(join(tmpdir(), 'keyloop-commitlint-'));
  try {
    copyFileSync(join(root, 'commitlint.config.cjs'), join(work, 'commitlint.config.cjs'));
    symlinkSync(join(process.cwd(), 'node_modules'), join(work, 'node_modules'));
    const single = join(root, 'commit-msg.txt');
    if (existsSync(single)) {
      const message = readFileSync(single, 'utf8');
      const r = lint(work, message);
      if (r.status !== 0)
        errors.push(
          `commitlint rejected ${JSON.stringify(message.trim())}: ${r.output
            .split('\n')
            .filter((l) => l.includes('✖'))
            .join(' | ')}`,
        );
      return errors;
    }
    for (const message of ACCEPT) {
      const r = lint(work, message);
      if (r.status !== 0)
        errors.push(`commitlint must accept ${JSON.stringify(message)}: ${r.output}`);
    }
    for (const [label, message] of REJECT) {
      const r = lint(work, message);
      if (r.status === 0)
        errors.push(`commitlint must reject ${label}: ${JSON.stringify(message)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return errors;
}

function realConfig() {
  const path = join(process.cwd(), 'commitlint.config.cjs');
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

export function good() {
  const files = { 'commit-msg.txt': 'chore: bootstrap scheduler\n' };
  const config = realConfig();
  if (config !== null) files['commitlint.config.cjs'] = config;
  return files;
}

export const fixtures = {
  'invalid-subject': {
    expect: /commitlint rejected "update stuff"|missing required file/,
    mutate(files) {
      files['commit-msg.txt'] = 'update stuff\n';
    },
  },
  'forbidden-trailer': {
    expect: /commitlint rejected[\s\S]*Co-Authored-By|missing required file/,
    mutate(files) {
      files['commit-msg.txt'] =
        'chore: bootstrap scheduler\n\nCo-Authored-By: Someone <someone@example.com>\n';
    },
  },
  'three-line-message': {
    expect: /commitlint rejected[\s\S]*third line|missing required file/,
    mutate(files) {
      files['commit-msg.txt'] = 'chore: bootstrap scheduler\nsecond line\nthird line\n';
    },
  },
  'config-accepts-anything': {
    expect: /must reject non-conventional subject|missing required file/,
    mutate(files) {
      delete files['commit-msg.txt'];
      files['commitlint.config.cjs'] = "module.exports = { rules: { 'subject-case': [0] } };\n";
    },
  },
};
