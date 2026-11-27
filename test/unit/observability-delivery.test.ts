import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

it('T7-DELIVERY runs alert and dashboard validation in full verify and hosted CI', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
  expect(pkg.scripts.verify.split(' && ')).toContain('npm run observability:check');
  expect(ci.jobs.docs.steps).toContainEqual({ run: 'npm run observability:check' });
});
