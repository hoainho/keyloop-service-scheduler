import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { json, text } from './util.mjs';

// Assembled so this validator's own source does not contain the forbidden directive text.
const DISABLE = ['eslint', 'disable'].join('-');
const REQUIRED = ['security/detect-object-injection', 'security/detect-eval-with-expression'];
const EXEMPTABLE = new Set(['security/detect-non-literal-fs-filename']);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', 'reports', '.tools', 'evidence', '.git'].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|mts|cts|js|mjs|cjs)$/.test(name)) out.push(full);
  }
  return out;
}

/** T0-17: reviewed ESLint security policy intact; no warn-only rules, no disables. */
export function validate(root) {
  const errors = [];
  const policy = json(root, 'tools/delivery/security/eslint-rules.json', errors);
  if (policy) {
    const levels = new Map(Object.entries(policy.rules ?? {}));
    for (const rule of REQUIRED) {
      if (levels.get(rule) !== 'error')
        errors.push(`reviewed list must contain ${rule} at "error" (missing or demoted)`);
    }
    for (const [rule, level] of Object.entries(policy.rules ?? {})) {
      if (level !== 'error')
        errors.push(`${rule} is "${level}"; every reviewed rule must be "error"`);
    }
    if (Object.keys(policy.rules ?? {}).length < 15)
      errors.push('reviewed list must contain the full recommended set (15 rules)');
    for (const [rule, reason] of Object.entries(policy.toolingExemptions ?? {})) {
      if (!EXEMPTABLE.has(rule))
        errors.push(`${rule} may not be exempted (blanket disables are not allowed)`);
      if (typeof reason !== 'string' || reason.length < 20)
        errors.push(`exemption for ${rule} needs a documented reason`);
    }
  }
  const lint = text(root, 'eslint.config.mjs', errors);
  if (lint !== null && !lint.includes('eslint-policy.mjs'))
    errors.push('eslint.config.mjs must load the shared reviewed policy');
  const gate = text(root, 'tools/delivery/security/eslint.security.config.mjs', errors);
  if (gate !== null && !gate.includes('eslint-policy.mjs'))
    errors.push('security gate config must load the shared reviewed policy');
  const pkg = json(root, 'package.json', errors);
  if (pkg) {
    if (!/--max-warnings[= ]0/.test(pkg.scripts?.lint ?? ''))
      errors.push('lint must use --max-warnings=0');
    if (!/tools\/delivery\/security\/eslint\.mjs/.test(pkg.scripts?.['security:eslint'] ?? ''))
      errors.push('security:eslint must run the wrapper');
  }
  for (const dir of ['src', 'scripts', 'test', 'tools']) {
    for (const file of walk(join(root, dir))) {
      if (readFileSync(file, 'utf8').includes(DISABLE))
        errors.push(`${file.replace(`${root}/`, '')}: ${DISABLE} comments are not allowed`);
    }
  }
  return errors;
}

export function good() {
  const rules = Object.fromEntries(
    [
      'detect-unsafe-regex',
      'detect-non-literal-regexp',
      'detect-non-literal-require',
      'detect-non-literal-fs-filename',
      'detect-eval-with-expression',
      'detect-pseudoRandomBytes',
      'detect-possible-timing-attacks',
      'detect-no-csrf-before-method-override',
      'detect-buffer-noassert',
      'detect-child-process',
      'detect-disable-mustache-escape',
      'detect-object-injection',
      'detect-new-buffer',
      'detect-bidi-characters',
      'detect-invisible-characters',
    ].map((r) => [`security/${r}`, 'error']),
  );
  return {
    'tools/delivery/security/eslint-rules.json': JSON.stringify({
      rules,
      toolingExemptions: {
        'security/detect-non-literal-fs-filename':
          'tooling reads caller-supplied project paths by design',
      },
    }),
    'eslint.config.mjs': "import './tools/delivery/security/eslint-policy.mjs';\n",
    'tools/delivery/security/eslint.security.config.mjs': "import './eslint-policy.mjs';\n",
    'package.json': JSON.stringify({
      scripts: {
        lint: 'eslint . --max-warnings=0',
        'security:eslint': 'node tools/delivery/security/eslint.mjs',
      },
    }),
    'src/app.ts': 'export const x = 1;\n',
  };
}

export const fixtures = {
  'missing-security-rule': {
    expect: /missing or demoted/,
    mutate(files) {
      const doc = JSON.parse(files['tools/delivery/security/eslint-rules.json']);
      doc.rules['security/detect-eval-with-expression'] = 'warn';
      delete doc.rules['security/detect-object-injection'];
      files['tools/delivery/security/eslint-rules.json'] = JSON.stringify(doc);
    },
  },
  'blanket-exemption': {
    expect: /may not be exempted/,
    mutate(files) {
      const doc = JSON.parse(files['tools/delivery/security/eslint-rules.json']);
      doc.toolingExemptions['security/detect-eval-with-expression'] =
        'we do not want this rule at all in tooling';
      files['tools/delivery/security/eslint-rules.json'] = JSON.stringify(doc);
    },
  },
  'inline-disable': {
    expect: /disable comments are not allowed/,
    mutate(files) {
      files['src/app.ts'] =
        `// ${DISABLE}-next-line security/detect-object-injection\nexport const x = 1;\n`;
    },
  },
  'warning-tolerant-lint': {
    expect: /--max-warnings=0/,
    mutate(files) {
      files['package.json'] = JSON.stringify({
        scripts: { lint: 'eslint .', 'security:eslint': 'node tools/delivery/security/eslint.mjs' },
      });
    },
  },
};
