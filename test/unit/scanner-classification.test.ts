import { describe, expect, it } from 'vitest';
import { classify as classifyAudit } from '../../tools/delivery/security/audit.mjs';
import { classify as classifyEslint } from '../../tools/delivery/security/eslint.mjs';
import { extract } from '../../tools/delivery/security/osv.mjs';
import { sarifFindings } from '../../tools/delivery/security/semgrep.mjs';

const highAdvisory = {
  vulnerabilities: {
    lodash: {
      via: [
        {
          source: 1,
          name: 'lodash',
          severity: 'high',
          url: 'https://github.com/advisories/GHSA-35jh-r3h4-6jhm',
          title: 'x',
        },
      ],
    },
  },
  metadata: { vulnerabilities: { high: 1 } },
};
const lockVersions = { lodash: '4.17.20' };
type AuditInput = { status: number; report: unknown; lockVersions: Record<string, string> };
const audit = classifyAudit as unknown as (input: AuditInput) => unknown[];

describe('scanner wrappers separate findings from infrastructure failures', () => {
  it('T0-15 npm audit: a real high advisory is a finding with its ID', () => {
    const findings = audit({ status: 1, report: highAdvisory, lockVersions });
    expect(findings).toEqual([
      expect.objectContaining({ id: 'GHSA-35jh-r3h4-6jhm', pkg: 'lodash', version: '4.17.20' }),
    ]);
    expect(
      classifyAudit({ status: 0, report: { vulnerabilities: {}, metadata: {} }, lockVersions }),
    ).toEqual([]);
  });

  it('T0-15 npm audit: .error, exit 1 without an advisory, odd statuses and bad JSON are infrastructure', () => {
    const run = (input: AuditInput) => () => audit(input);
    expect(
      run({
        status: 1,
        report: { error: { code: 'ENOTFOUND', summary: 'offline' } },
        lockVersions,
      }),
    ).toThrow(/reported an error/);
    expect(run({ status: 1, report: { vulnerabilities: {}, metadata: {} }, lockVersions })).toThrow(
      /without a high\/critical advisory ID/,
    );
    expect(run({ status: 0, report: highAdvisory, lockVersions })).toThrow(/inconsistent/);
    expect(run({ status: 2, report: { vulnerabilities: {}, metadata: {} }, lockVersions })).toThrow(
      /exited 2/,
    );
    expect(run({ status: 1, report: null, lockVersions })).toThrow(/no JSON/);
    expect(run({ status: 0, report: { metadata: {} }, lockVersions })).toThrow(/unrecognized/);
  });

  it('T0-16 OSV: vulnerability tuples are extracted; malformed reports are infrastructure', () => {
    const report = {
      results: [
        {
          packages: [
            {
              package: { name: 'lodash', version: '4.17.20' },
              vulnerabilities: [{ id: 'GHSA-35jh-r3h4-6jhm', aliases: ['CVE-2021-23337'] }],
            },
          ],
        },
      ],
    };
    expect(extract(report)).toEqual([
      { id: 'GHSA-35jh-r3h4-6jhm', aliases: ['CVE-2021-23337'], pkg: 'lodash', version: '4.17.20' },
    ]);
    expect(extract({ results: [] })).toEqual([]);
    expect(() => extract({})).toThrow(/unrecognized/);
  });

  it('T0-14 Semgrep: SARIF results map to rule IDs; empty SARIF is not a result', () => {
    const sarif = {
      runs: [
        {
          results: [
            {
              ruleId: 'javascript.jsonwebtoken.security.jwt-hardcode.hardcoded-jwt-secret',
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'app.js' },
                    region: { startLine: 5 },
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    expect(sarifFindings(sarif)).toEqual([
      {
        rule: 'javascript.jsonwebtoken.security.jwt-hardcode.hardcoded-jwt-secret',
        file: 'app.js',
        line: 5,
      },
    ]);
    expect(sarifFindings({ runs: [{ results: [] }] })).toEqual([]);
    expect(() => sarifFindings({})).toThrow(/no runs/);
  });

  it('T0-17 ESLint: only security rule findings count; parse errors and inconsistent exits are infrastructure', () => {
    const finding = [
      {
        filePath: '/x/bad.js',
        messages: [{ ruleId: 'security/detect-eval-with-expression', severity: 2, line: 1 }],
      },
    ];
    expect(classifyEslint(1, finding)).toEqual([
      expect.objectContaining({ rule: 'security/detect-eval-with-expression' }),
    ]);
    expect(classifyEslint(0, [{ filePath: '/x/ok.js', messages: [] }])).toEqual([]);
    expect(() =>
      classifyEslint(1, [
        {
          filePath: '/x/bad.js',
          messages: [{ ruleId: null, fatal: true, message: 'parse', line: 1 }],
        },
      ]),
    ).toThrow(/could not analyse/);
    expect(() => classifyEslint(1, [{ filePath: '/x/ok.js', messages: [] }])).toThrow(
      /not a finding/,
    );
    expect(() => classifyEslint(2, [])).toThrow(/exited 2/);
    expect(() => classifyEslint(0, finding)).toThrow(/inconsistent/);
  });
});
