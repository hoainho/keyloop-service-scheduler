import { parse } from 'yaml';
import { checkLinks } from './agents.mjs';
import { text } from './util.mjs';

const SHA = /^[^@\s]+@[0-9a-f]{40}$/;
const EXPECTED_TIMEOUTS = new Map([
  ['static', 8],
  ['docs', 5],
  ['integration', 12],
  ['security', 12],
  ['commitlint', 3],
  ['aggregate', 2],
]);
const CORE_CEILING = 42;
const REQUIRED_COMMANDS = new Map([
  [
    'static',
    [
      'npm ci',
      'npm run lint',
      'npm run format:check',
      'npm run typecheck',
      'npm run test:unit',
      'npm run build',
      'npm run check:boundaries',
    ],
  ],
  ['docs', ['npm ci', 'npm run check:bootstrap']],
  ['integration', ['npm ci', 'npm run build', 'npm run test:integration', 'npm run smoke:t0']],
  [
    'security',
    [
      'npm ci',
      'npm run security:semgrep',
      'npm run security:audit',
      'npm run security:osv',
      'npm run security:eslint',
    ],
  ],
  ['commitlint', ['npm ci', 'merge-base', '--from', '--to', 'npm run commitlint']],
]);
const CRITERIA = Array.from({ length: 19 }, (_, i) => `T0-${String(i + 1).padStart(2, '0')}`);

function stepsOf(job) {
  return Array.isArray(job?.steps) ? job.steps : [];
}

function runText(job) {
  return stepsOf(job)
    .map((s) => s.run ?? '')
    .join('\n');
}

function validateWorkflow(doc, errors) {
  const on = doc.on ?? doc.true;
  const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on ?? {});
  for (const event of ['push', 'pull_request']) {
    if (!events.includes(event)) errors.push(`ci.yml must run on ${event} (every push and PR)`);
  }
  const perms = doc.permissions;
  if (!perms || Object.keys(perms).length !== 1 || perms.contents !== 'read') {
    errors.push('ci.yml global permissions must be exactly { contents: read }');
  }
  const group = String(doc.concurrency?.group ?? '');
  for (const part of ['github.workflow', 'github.repository']) {
    if (!group.includes(part)) errors.push(`concurrency group must include ${part}`);
  }
  if (!group.includes('github.head_ref') && !group.includes('github.ref')) {
    errors.push('concurrency group must include the head branch');
  }
  if (doc.concurrency?.['cancel-in-progress'] !== true) {
    errors.push('concurrency must set cancel-in-progress: true so superseded runs are cancelled');
  }
  const jobs = new Map(Object.entries(doc.jobs ?? {}));
  let total = 0;
  for (const [id, minutes] of EXPECTED_TIMEOUTS) {
    const job = jobs.get(id);
    if (!job) {
      errors.push(`ci.yml is missing job ${id}`);
      continue;
    }
    if (!Number.isInteger(job['timeout-minutes'])) {
      errors.push(`job ${id} has no timeout-minutes (unbounded job)`);
      continue;
    }
    if (job['timeout-minutes'] !== minutes) {
      errors.push(`job ${id} timeout-minutes must be ${minutes}, found ${job['timeout-minutes']}`);
    }
    total += job['timeout-minutes'];
  }
  if (total > CORE_CEILING) errors.push(`core job timeouts sum to ${total} > ${CORE_CEILING}`);
  for (const [id, job] of jobs) {
    for (const step of stepsOf(job)) {
      if (step.uses && !SHA.test(step.uses)) {
        errors.push(`job ${id}: action ${step.uses} must be pinned to a 40-hex commit SHA`);
      }
      if (/\$\{\{\s*github\.event\./.test(step.run ?? '')) {
        errors.push(`job ${id}: run script interpolates event data; pass it through env`);
      }
      if (step['continue-on-error'] === true)
        errors.push(`job ${id}: continue-on-error would hide a failure`);
      if (/upload-sarif/.test(step.uses ?? ''))
        errors.push(`job ${id}: SARIF must stay a workflow artifact`);
      if (
        /setup-node/.test(step.uses ?? '') &&
        !/22\.22\.3|\.nvmrc/.test(JSON.stringify(step.with ?? {}))
      ) {
        errors.push(`job ${id}: setup-node must use Node 22.22.3`);
      }
    }
    if (job['continue-on-error'] === true)
      errors.push(`job ${id}: continue-on-error would hide a failure`);
  }
  for (const [id, commands] of REQUIRED_COMMANDS) {
    const job = jobs.get(id);
    if (!job) continue;
    const runs = runText(job);
    for (const command of commands) {
      if (!runs.includes(command)) errors.push(`job ${id} must run \`${command}\``);
    }
  }
  const integration = runText(jobs.get('integration'));
  if (jobs.get('integration') && !integration.includes('smoke:t0 -- --compose')) {
    errors.push('job integration must run `npm run smoke:t0 -- --compose`');
  }
  for (const id of ['integration', 'security']) {
    const job = jobs.get(id);
    if (!job) continue;
    const upload = stepsOf(job).find((s) => /upload-artifact/.test(s.uses ?? ''));
    if (!upload) errors.push(`job ${id} must upload failure outputs as an artifact`);
    else if (!/!cancelled\(\)|always\(\)|failure\(\)/.test(String(upload.if ?? ''))) {
      errors.push(`job ${id} artifact upload must run when the job fails`);
    }
  }
  const aggregate = jobs.get('aggregate');
  if (aggregate) {
    const needs = Array.isArray(aggregate.needs) ? aggregate.needs : [aggregate.needs];
    for (const id of EXPECTED_TIMEOUTS.keys()) {
      if (id !== 'aggregate' && !needs.includes(id)) errors.push(`aggregate must need ${id}`);
    }
    if (!/always\(\)/.test(String(aggregate.if ?? '')))
      errors.push('aggregate must run with if: always()');
    if (
      !/needs\.\*\.result|needs\.[a-z]+\.result/.test(runText(aggregate)) &&
      !/toJSON\(needs\)/.test(JSON.stringify(aggregate))
    ) {
      errors.push('aggregate must inspect the needed jobs results (cancellation is not green)');
    }
  }
}

/** T0-10: CI is bounded, cancel-superseded, pinned; evidence index links real captures. */
export function validate(root) {
  const errors = [];
  const ci = text(root, '.github/workflows/ci.yml', errors);
  if (ci !== null) {
    try {
      validateWorkflow(parse(ci), errors);
    } catch (error) {
      errors.push(`ci.yml is not valid YAML: ${error.message}`);
    }
  }
  const index = text(root, 'docs/evidence/T0/README.md', errors);
  if (index !== null) {
    const lines = index.split('\n');
    for (const id of CRITERIA) {
      const row = lines.find((l) => l.startsWith(`| ${id} `));
      if (!row) {
        errors.push(`evidence index has no row for ${id}`);
        continue;
      }
      const links = [...row.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1] ?? '');
      if (id === 'T0-19') {
        if (!links.some((l) => l.includes('preload-handoff')))
          errors.push(`${id} row must link the preload handoff`);
        continue;
      }
      if (!links.some((l) => l.includes('red')))
        errors.push(`${id} row has no link to a red capture`);
      if (!links.some((l) => l.includes('green')))
        errors.push(`${id} row has no link to a green capture`);
    }
    checkLinks(root, 'docs/evidence/T0/README.md', index, errors);
  }
  return errors;
}

const GOOD_CI = `name: CI
on:
  push:
  pull_request:
permissions:
  contents: read
concurrency:
  group: \${{ github.workflow }}-\${{ github.repository }}-\${{ github.head_ref || github.ref_name }}
  cancel-in-progress: true
jobs:
  static:
    runs-on: ubuntu-24.04
    timeout-minutes: 8
    steps:
      - uses: actions/checkout@${'a'.repeat(40)}
      - uses: actions/setup-node@${'b'.repeat(40)}
        with:
          node-version-file: .nvmrc
      - run: |
          npm ci
          npm run lint
          npm run format:check
          npm run typecheck
          npm run test:unit
          npm run build
          npm run check:boundaries
  docs:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - run: |
          npm ci
          npm run check:bootstrap
  integration:
    runs-on: ubuntu-24.04
    timeout-minutes: 12
    steps:
      - run: |
          npm ci
          npm run build
          npm run test:integration
          npm run smoke:t0
          npm run smoke:t0 -- --compose
      - if: \${{ !cancelled() }}
        uses: actions/upload-artifact@${'c'.repeat(40)}
  security:
    runs-on: ubuntu-24.04
    timeout-minutes: 12
    steps:
      - run: |
          npm ci
          npm run security:semgrep
          npm run security:audit
          npm run security:osv
          npm run security:eslint
      - if: \${{ !cancelled() }}
        uses: actions/upload-artifact@${'c'.repeat(40)}
  commitlint:
    runs-on: ubuntu-24.04
    timeout-minutes: 3
    steps:
      - run: |
          npm ci
          BASE=$(git merge-base "$BASE_SHA" "$HEAD_SHA")
          npm run commitlint -- --from "$BASE" --to "$HEAD_SHA"
  aggregate:
    runs-on: ubuntu-24.04
    timeout-minutes: 2
    needs: [static, docs, integration, security, commitlint]
    if: \${{ always() }}
    steps:
      - run: test "\${{ needs.static.result }}" = success
`;

function goodIndex() {
  const rows = CRITERIA.map((id) =>
    id === 'T0-19'
      ? `| ${id} | deferred | [handoff](preload-handoff.md) |`
      : `| ${id} | x | [red](${id}-red.txt) [green](${id}-green.txt) |`,
  );
  return ['# index', '| ID | what | evidence |', '| --- | --- | --- |', ...rows].join('\n');
}

export function good() {
  const files = {
    '.github/workflows/ci.yml': GOOD_CI,
    'docs/evidence/T0/README.md': goodIndex(),
    'docs/evidence/T0/preload-handoff.md': '# handoff\n',
  };
  for (const id of CRITERIA) {
    if (id === 'T0-19') continue;
    files[`docs/evidence/T0/${id}-red.txt`] = 'red\n';
    files[`docs/evidence/T0/${id}-green.txt`] = 'green\n';
  }
  return files;
}

export const fixtures = {
  'missing-ci-step-evidence-link': {
    expect: /T0-07 row has no link to a green capture/,
    mutate(files) {
      files['docs/evidence/T0/README.md'] = files['docs/evidence/T0/README.md']
        .split('\n')
        .map((l) => (l.startsWith('| T0-07 ') ? '| T0-07 | x | [red](T0-07-red.txt) |' : l))
        .join('\n');
    },
  },
  'unbounded-job': {
    expect: /job integration has no timeout-minutes/,
    mutate(files) {
      files['.github/workflows/ci.yml'] = files['.github/workflows/ci.yml'].replace(
        '    timeout-minutes: 12\n    steps:\n      - run: |\n          npm ci\n          npm run build\n          npm run test:integration',
        '    steps:\n      - run: |\n          npm ci\n          npm run build\n          npm run test:integration',
      );
    },
  },
  'uncancelled-superseded': {
    expect: /cancel-in-progress: true/,
    mutate(files) {
      files['.github/workflows/ci.yml'] = files['.github/workflows/ci.yml'].replace(
        'cancel-in-progress: true',
        'cancel-in-progress: false',
      );
    },
  },
  'unpinned-action': {
    expect: /must be pinned to a 40-hex commit SHA/,
    mutate(files) {
      files['.github/workflows/ci.yml'] = files['.github/workflows/ci.yml'].replace(
        `actions/checkout@${'a'.repeat(40)}`,
        'actions/checkout@v4',
      );
    },
  },
  'hidden-failure': {
    expect: /continue-on-error would hide a failure/,
    mutate(files) {
      files['.github/workflows/ci.yml'] = files['.github/workflows/ci.yml'].replace(
        '  security:\n    runs-on: ubuntu-24.04\n',
        '  security:\n    continue-on-error: true\n    runs-on: ubuntu-24.04\n',
      );
    },
  },
};
