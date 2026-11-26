import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { jobRuns } from '../gh-expr.mjs';

const SAFE_EVENTS = new Set(['push', 'pull_request']);

/** Event contexts a guard must classify. `repository.private` is the only trusted signal. */
const CASES = [
  ['private repository', { event_name: 'push', event: { repository: { private: true } } }, false],
  ['public repository', { event_name: 'push', event: { repository: { private: false } } }, true],
  [
    'public repository PR',
    { event_name: 'pull_request', event: { repository: { private: false } } },
    true,
  ],
  ['null private flag', { event_name: 'push', event: { repository: { private: null } } }, false],
  ['missing private flag', { event_name: 'push', event: { repository: {} } }, false],
  ['missing repository object', { event_name: 'push', event: {} }, false],
  ['string "false"', { event_name: 'push', event: { repository: { private: 'false' } } }, false],
  ['numeric 0', { event_name: 'push', event: { repository: { private: 0 } } }, false],
  ['empty string', { event_name: 'push', event: { repository: { private: '' } } }, false],
  ['object value', { event_name: 'push', event: { repository: { private: {} } } }, false],
];

function workflowFiles(root) {
  const dir = join(root, '.github/workflows');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => [f, readFileSync(join(dir, f), 'utf8')]);
}

const mentionsCodeql = (text) => /codeql/i.test(text);

/** T0-18: CodeQL exists only in one guarded, public-only job; guard evaluated semantically. */
export function validate(root) {
  const errors = [];
  const files = workflowFiles(root);
  const codeql = files.find(([name]) => name === 'codeql.yml');
  if (!codeql) {
    errors.push('missing required file: .github/workflows/codeql.yml');
    return errors;
  }
  for (const [name, content] of files) {
    if (name !== 'codeql.yml' && mentionsCodeql(content.replace(/^\s*#.*$/gm, ''))) {
      errors.push(`${name}: CodeQL must only appear in codeql.yml (unguarded invocation)`);
    }
  }
  let doc;
  try {
    doc = parse(codeql[1]);
  } catch (error) {
    errors.push(`codeql.yml is not valid YAML: ${error.message}`);
    return errors;
  }
  const on = doc.on ?? doc.true; // YAML 1.1 parsers may map `on` to true
  const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on ?? {});
  if (events.length === 0) errors.push('codeql.yml needs explicit triggers');
  for (const event of events) {
    if (!SAFE_EVENTS.has(event))
      errors.push(`codeql.yml trigger ${event} is not an approved safe event (push, pull_request)`);
  }
  const perms = doc.permissions;
  if (!perms || Object.keys(perms).length !== 1 || perms.contents !== 'read') {
    errors.push('codeql.yml global permissions must be exactly { contents: read }');
  }
  const jobs = Object.entries(doc.jobs ?? {});
  if (jobs.length === 0) errors.push('codeql.yml defines no jobs');
  for (const [id, job] of jobs) {
    const body = JSON.stringify(job);
    const usesCodeql = mentionsCodeql(body);
    if (job.permissions?.['security-events'] && !usesCodeql) {
      errors.push(`job ${id}: security-events permission belongs only to the guarded CodeQL job`);
    }
    if (!usesCodeql) continue;
    if (job.if === undefined) {
      errors.push(`job ${id}: CodeQL job has no \`if\` guard (unguarded invocation/upload)`);
      continue;
    }
    for (const [label, context, expected] of CASES) {
      const runs = jobRuns(job.if, { github: context });
      if (runs !== expected) {
        errors.push(
          `job ${id}: guard ${JSON.stringify(job.if)} ${runs ? 'RUNS' : 'skips'} for ${label}, expected ${expected ? 'run' : 'skip'}`,
        );
      }
    }
  }
  return errors;
}

const GUARD = "${{ toJSON(github.event.repository.private) == 'false' }}";

function workflow({
  guard = GUARD,
  trigger = '[push, pull_request]',
  perms = '  contents: read',
} = {}) {
  return [
    'name: CodeQL',
    `on: ${trigger}`,
    'permissions:',
    perms,
    'jobs:',
    '  analyze:',
    guard ? `    if: ${guard}` : '',
    '    runs-on: ubuntu-24.04',
    '    permissions:',
    '      contents: read',
    '      security-events: write',
    '    steps:',
    '      - uses: github/codeql-action/init@v3',
    '      - uses: github/codeql-action/analyze@v3',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

export function good() {
  return {
    '.github/workflows/codeql.yml': workflow(),
    '.github/workflows/ci.yml':
      'name: CI\non: [push]\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo ok\n',
  };
}

export const fixtures = {
  'private-unguarded-job': {
    expect: /no `if` guard/,
    mutate(files) {
      files['.github/workflows/codeql.yml'] = workflow({ guard: '' });
    },
  },
  'loose-null-equality-guard': {
    expect: /RUNS for null private flag/,
    mutate(files) {
      files['.github/workflows/codeql.yml'] = workflow({
        guard: 'github.event.repository.private == false',
      });
    },
  },
  'inverted-guard': {
    expect: /RUNS for private repository/,
    mutate(files) {
      files['.github/workflows/codeql.yml'] = workflow({
        guard: "${{ toJSON(github.event.repository.private) == 'true' }}",
      });
    },
  },
  'unsafe-trigger': {
    expect: /not an approved safe event/,
    mutate(files) {
      files['.github/workflows/codeql.yml'] = workflow({ trigger: '[pull_request_target]' });
    },
  },
  'codeql-in-ci-workflow': {
    expect: /ci\.yml: CodeQL must only appear in codeql\.yml/,
    mutate(files) {
      files['.github/workflows/ci.yml'] += '      - uses: github/codeql-action/init@v3\n';
    },
  },
  'global-security-events-write': {
    expect: /global permissions must be exactly/,
    mutate(files) {
      files['.github/workflows/codeql.yml'] = workflow({
        perms: '  contents: read\n  security-events: write',
      });
    },
  },
};
