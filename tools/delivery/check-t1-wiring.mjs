// T1 integration acceptance: run unchanged before/after shared-file edits. Delivery-only, no product imports.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const errors = [];
const assertRule = (ok, id, message) => {
  if (!ok) errors.push(`${id}: ${message}`);
};
const scripts = new Map(Object.entries(JSON.parse(read('package.json')).scripts));
assertRule(
  scripts.get('docs:check') === 'node tools/delivery/check-docs.mjs',
  'T1-07-SCRIPTS',
  'docs:check must invoke the delivery checker',
);
assertRule(
  scripts.get('diagrams:render') === 'node tools/delivery/render-diagrams.mjs',
  'T1-07-SCRIPTS',
  'diagrams:render must invoke the pinned render wrapper',
);
assertRule(
  scripts.get('verify')?.includes('npm run docs:check -- T1'),
  'T1-07-VERIFY',
  'verify must include T1 docs acceptance',
);
const jobs = new Map(Object.entries(parse(read('.github/workflows/ci.yml')).jobs));
const runs = (name) => (jobs.get(name)?.steps ?? []).map((s) => s.run ?? '').join('\n');
for (const command of [
  'npm run docs:check -- T1',
  'node tools/delivery/check-docs.mjs --self-test T1',
]) {
  assertRule(runs('docs').includes(command), 'T1-07-DOCS-CI', `docs job missing ${command}`);
}
const diagrams = jobs.get('diagrams');
assertRule(
  Number.isInteger(diagrams?.['timeout-minutes']) && diagrams['timeout-minutes'] <= 6,
  'T1-07-BOUNDED',
  'diagrams job needs a timeout <= 6 minutes',
);
for (const command of [
  'npm ci',
  'npm ci --prefix tools/delivery',
  'security/audit.mjs --target tools/delivery',
  'security/osv.mjs --target tools/delivery',
  'npm run diagrams:render -- T1 --out reports/diagrams',
]) {
  assertRule(
    runs('diagrams').includes(command),
    'T1-07-RENDER-CI',
    `diagrams job missing ${command}`,
  );
}
assertRule(
  jobs.get('aggregate')?.needs?.includes('diagrams'),
  'T1-07-AGGREGATE',
  'aggregate must require diagrams success',
);
const readme = read('README.md');
assertRule(
  readme.includes('](docs/system-design.md)') &&
    !readme.includes('system design document is upcoming'),
  'T1-07-REVIEWER-LINK',
  'reviewer path must link the completed design',
);
assertRule(
  readme.includes('docs:check -- T1') && readme.includes('diagrams:render -- T1'),
  'T1-07-README-COMMANDS',
  'README needs both normal T1 entry points',
);
assertRule(
  readme.includes('reviewers can skip'),
  'T1-07-REVIEWER-LINK',
  'delivery-only tooling stays explicitly skippable',
);
assertRule(
  read('docs/ai-collaboration/log.md').includes('## T1:'),
  'T1-07-AI-LOG',
  'append the actual T1 collaboration entry',
);
console.log(`T1 wiring: ${errors.length ? 'FAILED' : 'OK'}`);
for (const error of errors) console.log(`  - ${error}`);
process.exitCode = errors.length ? 1 : 0;
