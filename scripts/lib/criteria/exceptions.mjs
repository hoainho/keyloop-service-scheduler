import { validateExceptions } from '../../security/exceptions.mjs';
import { json, text } from './util.mjs';

/** T0-15 (policy half): parse and validate security/exceptions.json. */
export function validate(root) {
  const errors = [];
  const raw = text(root, 'security/exceptions.json', errors);
  if (raw === null) return errors;
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch (error) {
    return [`security/exceptions.json is not valid JSON: ${error.message}`];
  }
  errors.push(...validateExceptions(doc));
  if (
    !root.includes('keyloop-fixture-') &&
    Array.isArray(doc.exceptions) &&
    doc.exceptions.length !== 0
  ) {
    errors.push('the shipped exception list must be empty by default (no invented waiver)');
  }
  void json;
  return errors;
}

const SYNTHETIC = {
  advisory: 'GHSA-xxxx-yyyy-zzzz',
  package: 'example-package',
  version: '1.2.3',
  reason: 'synthetic fixture entry for parser tests only',
  approval: 'SYNTHETIC-TEST-FIXTURE (not a real Nho approval)',
};

function entry(approvedAt, expiresAt, extra = {}) {
  return JSON.stringify({
    version: 1,
    exceptions: [{ ...SYNTHETIC, approvedAt, expiresAt, ...extra }],
  });
}

function now() {
  return new Date();
}
const iso = (offsetDays) => new Date(now().getTime() + offsetDays * 86_400_000).toISOString();

export function good() {
  return { 'security/exceptions.json': JSON.stringify({ version: 1, exceptions: [] }) };
}

export const fixtures = {
  expired: {
    expect: /is expired/,
    mutate(files) {
      files['security/exceptions.json'] = entry(iso(-10), iso(-1));
    },
  },
  'missing-approval': {
    expect: /approval must reference/,
    mutate(files) {
      files['security/exceptions.json'] = entry(iso(-1), iso(5), { approval: '' });
    },
  },
  'over-14-days': {
    expect: /exceeds 14 days/,
    mutate(files) {
      files['security/exceptions.json'] = entry(iso(-1), iso(20));
    },
  },
  'wildcard-package': {
    expect: /exact package name/,
    mutate(files) {
      files['security/exceptions.json'] = entry(iso(-1), iso(5), { package: '*' });
    },
  },
  'version-range': {
    expect: /exact version/,
    mutate(files) {
      files['security/exceptions.json'] = entry(iso(-1), iso(5), { version: '^1.0.0' });
    },
  },
  malformed: {
    expect: /not valid JSON/,
    mutate(files) {
      files['security/exceptions.json'] = '{ not json';
    },
  },
};
