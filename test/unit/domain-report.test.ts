import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  checkReport,
  domainSources,
  readDomainReport,
} from '../../tools/delivery/domain-report.mjs';

function report(status: string) {
  return {
    files: Object.fromEntries(
      domainSources().map((path: string) => [
        path,
        {
          source: readFileSync(path, 'utf8'),
          mutants: [{ id: '0', status, location: { start: { line: 1 } } }],
        },
      ]),
    ),
  };
}
it('DOMAIN refuses a missing domain file even when all reported mutants died', () => {
  const candidate = report('Killed');
  delete candidate.files['src/domain/allocation.ts'];
  expect(() => checkReport(candidate)).toThrow(/full domain scope/);
});
it('DOMAIN refuses a run with a timed-out mutant', () => {
  expect(() => checkReport(report('Timeout'))).toThrow(/unacceptable mutant status Timeout/);
});
it('DOMAIN refuses empty mutation results even with matching source text', () => {
  const candidate = report('Killed');
  for (const file of Object.values(candidate.files)) file.mutants.length = 0;
  expect(() => checkReport(candidate)).toThrow(/empty mutation report/);
});

it('DOMAIN rejects a truncated HTML artifact containing the report name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-domain-report-'));
  try {
    writeFileSync(join(dir, 'mutation.html'), '<html><mutation-test-report-app>');
    writeFileSync(join(dir, 'mutation.json'), '{}');
    expect(() => readDomainReport(dir)).toThrow(/HTML report/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
