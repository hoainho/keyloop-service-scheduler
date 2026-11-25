import { describe, expect, it } from 'vitest';
import { isExcepted, validateExceptions } from '../../tools/delivery/security/exceptions.mjs';

const NOW = new Date('2026-11-25T12:00:00.000Z');
const SYNTHETIC = {
  advisory: 'GHSA-xxxx-yyyy-zzzz',
  package: 'example-package',
  version: '1.2.3',
  reason: 'synthetic parser fixture, not a real approval',
  approval: 'SYNTHETIC-TEST-FIXTURE (not a real Nho approval)',
  approvedAt: '2026-11-24T12:00:00.000Z',
  expiresAt: '2026-11-30T12:00:00.000Z',
};
const doc = (entry: object) => ({ version: 1, exceptions: [{ ...SYNTHETIC, ...entry }] });

describe('approved-exception policy parser (injected clock, synthetic approval metadata)', () => {
  it('T0-15 the shipped default (empty list) and a valid synthetic entry parse', () => {
    expect(validateExceptions({ version: 1, exceptions: [] }, NOW)).toEqual([]);
    expect(validateExceptions(doc({}), NOW)).toEqual([]);
  });

  it('T0-15 rejects expired, over-14-day, missing-approval, wildcard, range and malformed entries', () => {
    const problems = (entry: object) => validateExceptions(doc(entry), NOW).join('|');
    expect(problems({ expiresAt: '2026-11-25T11:59:59.000Z' })).toMatch(/is expired/);
    expect(problems({ expiresAt: '2026-12-09T12:00:01.000Z' })).toMatch(/exceeds 14 days/);
    expect(problems({ approval: '' })).toMatch(/approval must reference/);
    expect(problems({ package: '*' })).toMatch(/exact package name/);
    expect(problems({ version: '^1.2.3' })).toMatch(/exact version/);
    expect(problems({ approvedAt: 'yesterday' })).toMatch(/ISO-8601/);
    expect(
      problems({ approvedAt: '2026-11-26T12:00:00.000Z', expiresAt: '2026-11-28T00:00:00.000Z' }),
    ).toMatch(/future/);
    expect(validateExceptions({ nope: true }, NOW).join('|')).toMatch(/version must be 1/);
    expect(validateExceptions(null, NOW)).toEqual(['exceptions document must be an object']);
  });

  it('T0-15 matches only the exact advisory, package and version tuple', () => {
    const list = [SYNTHETIC];
    expect(
      isExcepted(list, { ids: ['ghsa-xxxx-yyyy-zzzz'], pkg: 'example-package', version: '1.2.3' }),
    ).toBe(true);
    expect(
      isExcepted(list, { ids: ['GHSA-xxxx-yyyy-zzzz'], pkg: 'example-package', version: '1.2.4' }),
    ).toBe(false);
    expect(isExcepted(list, { ids: ['GHSA-xxxx-yyyy-zzzz'], pkg: 'other', version: '1.2.3' })).toBe(
      false,
    );
    expect(
      isExcepted(list, {
        ids: ['CVE-2026-0001', 'GHSA-xxxx-yyyy-zzzz'],
        pkg: 'example-package',
        version: '1.2.3',
      }),
    ).toBe(true);
  });
});
