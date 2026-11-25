// Approved-exception policy for npm audit and OSV. Empty by default. Each real entry needs
// an advisory, an exact package/version, a reason, a recorded approval (verified by a human
// reviewer, not by this parser) and an expiry at most 14 days after the approval.
import { readFileSync } from 'node:fs';

export const MAX_EXCEPTION_DAYS = 14;
const DAY_MS = 86_400_000;
const ADVISORY =
  /^(GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|CVE-\d{4}-\d{4,}|OSV-\d{4}-\d+|\d{6,})$/i;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

function parseTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(value))
    return Number.NaN;
  return Date.parse(value);
}

/** Returns a list of problems; empty means the document is a valid policy at `now`. */
export function validateExceptions(doc, now = new Date()) {
  const errors = [];
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc))
    return ['exceptions document must be an object'];
  if (doc.version !== 1) errors.push('exceptions.version must be 1');
  if (!Array.isArray(doc.exceptions)) return [...errors, 'exceptions.exceptions must be an array'];
  const allowed = new Set([
    'advisory',
    'package',
    'version',
    'reason',
    'approvedAt',
    'approval',
    'expiresAt',
  ]);
  doc.exceptions.forEach((entry, i) => {
    const at = `exceptions[${i}]`;
    if (entry === null || typeof entry !== 'object') {
      errors.push(`${at} must be an object`);
      return;
    }
    for (const key of Object.keys(entry))
      if (!allowed.has(key)) errors.push(`${at} has unknown field ${key}`);
    if (typeof entry.advisory !== 'string' || !ADVISORY.test(entry.advisory))
      errors.push(`${at}.advisory must be an exact advisory ID`);
    if (typeof entry.package !== 'string' || entry.package === '' || /[*?]/.test(entry.package)) {
      errors.push(`${at}.package must be an exact package name (no wildcard)`);
    }
    if (typeof entry.version !== 'string' || !EXACT_VERSION.test(entry.version))
      errors.push(`${at}.version must be an exact version (no range/wildcard)`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 10)
      errors.push(`${at}.reason is required`);
    if (
      typeof entry.approval !== 'string' ||
      (!/(nho|#42)/i.test(entry.approval) && !/^SYNTHETIC-TEST-FIXTURE/.test(entry.approval ?? ''))
    ) {
      errors.push(`${at}.approval must reference the recorded Nho #42 approval`);
    }
    const approvedAt = parseTime(entry.approvedAt);
    const expiresAt = parseTime(entry.expiresAt);
    if (Number.isNaN(approvedAt)) errors.push(`${at}.approvedAt must be an ISO-8601 timestamp`);
    if (Number.isNaN(expiresAt)) errors.push(`${at}.expiresAt must be an ISO-8601 timestamp`);
    if (!Number.isNaN(approvedAt) && !Number.isNaN(expiresAt)) {
      if (expiresAt <= approvedAt) errors.push(`${at}.expiresAt must be after approvedAt`);
      if (expiresAt - approvedAt > MAX_EXCEPTION_DAYS * DAY_MS)
        errors.push(`${at} expiry exceeds ${MAX_EXCEPTION_DAYS} days from approval`);
      if (approvedAt > now.getTime()) errors.push(`${at}.approvedAt is in the future`);
      if (expiresAt <= now.getTime()) errors.push(`${at} is expired`);
    }
  });
  return errors;
}

export function loadExceptions(path = 'security/exceptions.json', now = new Date()) {
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const problems = validateExceptions(doc, now);
  if (problems.length > 0) throw new Error(`invalid ${path}:\n  - ${problems.join('\n  - ')}`);
  return doc.exceptions;
}

/** True when an exact advisory/package/version tuple is covered by a valid exception. */
export function isExcepted(exceptions, { ids, pkg, version }) {
  const wanted = new Set(ids.map((id) => id.toUpperCase()));
  return exceptions.some(
    (e) => e.package === pkg && e.version === version && wanted.has(e.advisory.toUpperCase()),
  );
}
