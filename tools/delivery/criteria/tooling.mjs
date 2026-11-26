import { spawnSync } from 'node:child_process';
import { removeTarget, targetBlock } from '../make.mjs';
import { json, text } from './util.mjs';

const REQUIRED_SCRIPTS = [
  'lint',
  'format',
  'format:check',
  'typecheck',
  'build',
  'start',
  'dev',
  'test',
  'test:unit',
  'test:integration',
  'check:bootstrap',
  'check:boundaries',
  'smoke:t0',
  'security:semgrep',
  'security:audit',
  'security:osv',
  'security:eslint',
  'security',
  'verify',
  'commitlint',
];
const REQUIRED_TARGETS = ['install', 'check', 'build', 'run', 'db-up', 'db-down'];
const VERIFY_ORDER = [
  'lint',
  'format:check',
  'typecheck',
  'test',
  'build',
  'check:bootstrap',
  'check:boundaries',
  'security',
  'smoke:t0',
];

/** T0-09: required scripts/targets, non-mutating checks, ordered fail-fast verify. */
export function validate(root) {
  const errors = [];
  const pkg = json(root, 'package.json', errors);
  const make = text(root, 'Makefile', errors);
  if (pkg) {
    const s = pkg.scripts ?? {};
    const defined = new Map(Object.entries(s));
    for (const name of REQUIRED_SCRIPTS)
      if (!defined.get(name)) errors.push(`package.json scripts.${name} is missing`);
    if (s.lint && !/--max-warnings[= ]0/.test(s.lint))
      errors.push('lint must pass --max-warnings=0');
    if (
      s['format:check'] &&
      (!/prettier/.test(s['format:check']) ||
        !/--check/.test(s['format:check']) ||
        /--write/.test(s['format:check']))
    ) {
      errors.push('format:check must be a non-mutating `prettier --check`');
    }
    if (s.typecheck && !/tsc[^&|]*--noEmit/.test(s.typecheck))
      errors.push('typecheck must be `tsc --noEmit`');
    if (s.verify) {
      let at = -1;
      for (const step of VERIFY_ORDER) {
        const idx = s.verify.indexOf(`npm run ${step}`);
        const alt = step === 'test' ? s.verify.search(/npm test\b/) : -1;
        const pos = idx === -1 ? alt : idx;
        if (pos === -1) errors.push(`verify must run ${step}`);
        else if (pos < at) errors.push(`verify must run ${step} after the preceding steps (order)`);
        else at = pos;
      }
      if (/;|\|\|/.test(s.verify)) errors.push('verify must fail fast (&& only)');
    }
  }
  if (make !== null) {
    for (const t of REQUIRED_TARGETS) {
      if (!targetBlock(make, t)) errors.push(`Makefile target ${t} is missing`);
    }
    const check = targetBlock(make, 'check');
    const recipe = check ? check.recipe.join('\n') : '';
    if (check && /(--write|npm run format\s*$|npm run format\s)/m.test(recipe)) {
      errors.push('make check must not mutate sources');
    }
    if (check && !recipe.includes('lint')) errors.push('make check must run lint');
  }
  return errors;
}

/** Real lint/format must reject invalid TypeScript (run against stdin, no files written). */
export function extraSelfTest() {
  const results = [];
  const bad = "const unused = 1\nexport const x = eval('2')\n";
  const lint = spawnSync(
    'node_modules/.bin/eslint',
    ['--max-warnings=0', '--stdin', '--stdin-filename', 'src/__fixture__.ts'],
    { input: bad, encoding: 'utf8' },
  );
  results.push({
    name: 'eslint rejects invalid temporary TS fixture',
    pass: lint.status === 1 && /no-eval|no-unused-vars|detect-eval/.test(lint.stdout),
    detail: `nested exit ${lint.status}`,
  });
  const fmt = spawnSync('node_modules/.bin/prettier', ['--stdin-filepath', 'src/__fixture__.ts'], {
    input: 'export   const   y =   1\n',
    encoding: 'utf8',
  });
  results.push({
    name: 'prettier would rewrite badly formatted temporary TS fixture',
    pass: fmt.status === 0 && fmt.stdout !== 'export   const   y =   1\n',
    detail: `nested exit ${fmt.status}`,
  });
  return results;
}

const SCRIPTS = Object.fromEntries(REQUIRED_SCRIPTS.map((n) => [n, `echo ${n}`]));
SCRIPTS.lint = 'eslint . --max-warnings=0';
SCRIPTS['format:check'] = 'prettier --check .';
SCRIPTS.typecheck = 'tsc --noEmit';
SCRIPTS.verify = VERIFY_ORDER.map((s) => (s === 'test' ? 'npm test' : `npm run ${s}`)).join(' && ');

export function good() {
  return {
    'package.json': JSON.stringify({ scripts: SCRIPTS }),
    Makefile: [...REQUIRED_TARGETS]
      .map((t) =>
        t === 'check' ? 'check:\n\tnpm run lint\n\tnpm run format:check\n' : `${t}:\n\t@true\n`,
      )
      .join('\n'),
  };
}

export const fixtures = {
  'missing-check-target': {
    expect: /Makefile target check is missing/,
    mutate(files) {
      files.Makefile = removeTarget(files.Makefile, 'check');
    },
  },
  'mutating-format-check': {
    expect: /non-mutating/,
    mutate(files) {
      const pkg = JSON.parse(files['package.json']);
      pkg.scripts['format:check'] = 'prettier --write .';
      files['package.json'] = JSON.stringify(pkg);
    },
  },
  'warning-tolerant-lint': {
    expect: /--max-warnings=0/,
    mutate(files) {
      const pkg = JSON.parse(files['package.json']);
      pkg.scripts.lint = 'eslint .';
      files['package.json'] = JSON.stringify(pkg);
    },
  },
  'unordered-verify': {
    expect: /verify must run (typecheck|lint)[^\n]*\(order\)|verify must run build/,
    mutate(files) {
      const pkg = JSON.parse(files['package.json']);
      pkg.scripts.verify = pkg.scripts.verify.replace('npm run lint && ', '') + ' && npm run lint';
      files['package.json'] = JSON.stringify(pkg);
    },
  },
};
