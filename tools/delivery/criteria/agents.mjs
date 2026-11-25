import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { has, json, text } from './util.mjs';

const AGENT_RULES = [
  [/test[s]?[- ]first|tdd/i, 'tests-first (TDD) rule'],
  [/owned files|file ownership|owned paths/i, 'owned-files rule'],
  [/red[\s\S]{0,80}green|red\/green/i, 'criterion red/green evidence rule'],
  [/inherited[- ]green|npm ci && npm run verify/i, 'inherited-green preflight rule'],
  [
    /never (weaken|skip|delete)|do not (weaken|skip|delete)/i,
    'no weakened/skipped/deleted tests rule',
  ],
  [/secret|pii/i, 'no secrets/PII rule'],
  [/git config|identity/i, 'no git config/identity change rule'],
  [/conventional commit/i, 'conventional commit rule'],
  [/co-authored-by|trailer/i, 'no AI/Co-Authored-By trailer rule'],
  [/approval|coordinator|nho/i, 'approval boundary rule'],
];

const IGNORE_ENTRIES = ['.env', 'node_modules/', 'dist/', 'reports/', '*.pem', '*.key'];

function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

function anchorsOf(markdown) {
  const out = new Set();
  for (const m of markdown.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) out.add(slug(m[1]));
  return out;
}

export function checkLinks(root, file, markdown, errors) {
  for (const m of markdown.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    if (/^(https?:|mailto:)/.test(target)) continue;
    const [path, anchor] = target.split('#');
    const full = path ? normalize(join(dirname(join(root, file)), path)) : join(root, file);
    if (!existsSync(full)) {
      errors.push(`${file}: broken link target ${target}`);
      continue;
    }
    if (anchor && full.endsWith('.md')) {
      if (!anchorsOf(readFileSync(full, 'utf8')).has(anchor)) {
        errors.push(`${file}: link ${target} points at a missing anchor`);
      }
    }
  }
}

function scriptsAndTargets(root) {
  const errors = [];
  const pkg = json(root, 'package.json', errors);
  const make = has(root, 'Makefile') ? readFileSync(join(root, 'Makefile'), 'utf8') : '';
  const targets = new Set([...make.matchAll(/^([A-Za-z0-9_.-]+):/gm)].map((m) => m[1]));
  return { scripts: new Set(Object.keys(pkg?.scripts ?? {})), targets };
}

/** T0-12: agent rules, README reviewer path + AI narrative skeleton, secret ignores. */
export function validate(root) {
  const errors = [];
  const agents = text(root, 'AGENTS.md', errors);
  if (agents !== null) {
    for (const [pattern, label] of AGENT_RULES) {
      if (!pattern.test(agents)) errors.push(`AGENTS.md is missing the ${label}`);
    }
  }

  const ignore = text(root, '.gitignore', errors);
  if (ignore !== null) {
    const lines = new Set(ignore.split('\n').map((l) => l.trim()));
    for (const entry of IGNORE_ENTRIES) {
      if (!lines.has(entry)) errors.push(`.gitignore must ignore ${entry}`);
    }
  }

  const readme = text(root, 'README.md', errors);
  if (readme !== null) {
    const headings = [...readme.matchAll(/^(#{1,6})\s+(.+?)\s*$/gm)];
    const title = headings.find((h) => h[1] === '#');
    if (!title) errors.push('README.md needs a title heading');
    const firstH2 = headings.find((h) => h[1] === '##');
    if (!firstH2 || !/^reviewer'?s 5-minute path$/i.test(firstH2[2] ?? '')) {
      errors.push(
        'README.md must open (first section after the title) with "Reviewer\'s 5-minute path"',
      );
    } else {
      const start = readme.indexOf(firstH2[0]);
      const rest = readme.slice(start + firstH2[0].length);
      const next = rest.search(/^##\s/m);
      const section = next === -1 ? rest : rest.slice(0, next);
      if (section.split('\n').length > 40)
        errors.push('the 5-minute path must stay concise (<= 40 lines)');
      if (!/```(?:bash|sh)\n[\s\S]+?```/.test(section))
        errors.push('the 5-minute path needs one runnable command block');
      if (!/scaffold/i.test(section) || !/(upcoming|planned|later|not yet)/i.test(section)) {
        errors.push(
          'the 5-minute path must distinguish the runnable scaffold from the upcoming scheduling core',
        );
      }
      if (!/docs\/design|docs\/adr/.test(section))
        errors.push('the 5-minute path must point at design docs and ADRs');
      if (!/src\//.test(section) || !/test\//.test(section)) {
        errors.push('the 5-minute path must say where core logic and tests live');
      }
    }
    if (!headings.some((h) => /^ai collaboration narrative$/i.test(h[2] ?? ''))) {
      errors.push('README.md must contain an "AI Collaboration Narrative" section skeleton');
    }
    checkLinks(root, 'README.md', readme, errors);

    const { scripts, targets } = scriptsAndTargets(root);
    for (const block of readme.matchAll(/```(?:bash|sh)\n([\s\S]+?)```/g)) {
      for (const m of (block[1] ?? '').matchAll(/npm run ([\w:.-]+)/g)) {
        if (!scripts.has(m[1] ?? '')) errors.push(`README references missing npm script: ${m[1]}`);
      }
      for (const m of (block[1] ?? '').matchAll(/^\s*make ([\w-]+)/gm)) {
        if (!targets.has(m[1] ?? '')) errors.push(`README references missing make target: ${m[1]}`);
      }
    }
  }
  return errors;
}

export function good() {
  return {
    'AGENTS.md': [
      '# Rules',
      '- Tests first (TDD); owned files only.',
      '- Capture red/green evidence per criterion.',
      '- Inherited-green preflight: npm ci && npm run verify.',
      '- Never weaken, skip or delete tests.',
      '- No secrets or PII.',
      '- Never change git config or identity.',
      '- Conventional commit subjects, no Co-Authored-By or AI trailer.',
      '- Coordinator and Nho approval boundaries.',
    ].join('\n'),
    '.gitignore': ['.env', 'node_modules/', 'dist/', 'reports/', '*.pem', '*.key'].join('\n'),
    Makefile: 'check:\n\tnpm run lint\n',
    'package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }),
    'docs/design/plan.md': '# Plan\n',
    'README.md': [
      '# Title',
      '',
      "## Reviewer's 5-minute path",
      'A scaffold runs today; the scheduling core is upcoming.',
      '```bash',
      'make check',
      '```',
      'Core logic: `src/`, tests: `test/`, design: [plan](docs/design/plan.md), ADRs in docs/adr.',
      '',
      '## AI Collaboration Narrative',
      'Skeleton.',
    ].join('\n'),
  };
}

export const fixtures = {
  'missing-tdd-or-secret-ignore': {
    expect: /missing the tests-first[\s\S]*must ignore \.env/,
    mutate(files) {
      files['AGENTS.md'] = files['AGENTS.md'].replace(
        '- Tests first (TDD); owned files only.',
        '- Owned files only.',
      );
      files['.gitignore'] = files['.gitignore'].replace('.env\n', '');
    },
  },
  'missing-ai-narrative': {
    expect: /AI Collaboration Narrative/,
    mutate(files) {
      files['README.md'] = files['README.md'].replace('## AI Collaboration Narrative', '## Notes');
    },
  },
  'broken-readme-link': {
    expect: /broken link target docs\/design\/missing\.md/,
    mutate(files) {
      files['README.md'] = files['README.md'].replace(
        'docs/design/plan.md',
        'docs/design/missing.md',
      );
    },
  },
  'path-not-first': {
    expect: /must open/,
    mutate(files) {
      files['README.md'] = files['README.md'].replace(
        "## Reviewer's 5-minute path",
        "## Overview\nx\n\n## Reviewer's 5-minute path",
      );
    },
  },
  'unrunnable-command': {
    expect: /missing npm script: nonexistent|missing make target: nothing/,
    mutate(files) {
      files['README.md'] = files['README.md'].replace('make check', 'npm run nonexistent');
    },
  },
};
