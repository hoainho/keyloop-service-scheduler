// npm audit wrapper: raw report preserved, classification fails closed.
//   node tools/delivery/security/audit.mjs [--target <dir>]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, InfraError, REPORT_DIR, exec, main, targetFrom, write } from './lib.mjs';
import { isExcepted, loadExceptions } from './exceptions.mjs';

/** Pure classification of an `npm audit --json` result (exported for tests). */
export function classify({ status, report, lockVersions: lockVersionEntries }) {
  const lockVersions = new Map(Object.entries(lockVersionEntries));
  if (report === null || typeof report !== 'object')
    throw new InfraError('npm audit produced no JSON report');
  if (report.error)
    throw new InfraError(
      `npm audit reported an error: ${report.error.code ?? 'unknown'} ${report.error.summary ?? ''}`.trim(),
    );
  if (report.vulnerabilities === undefined || report.metadata === undefined) {
    throw new InfraError('npm audit JSON has no vulnerabilities/metadata (unrecognized report)');
  }
  const findings = [];
  for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
    for (const via of vuln.via ?? []) {
      if (typeof via !== 'object' || !['high', 'critical'].includes(via.severity)) continue;
      const id = /GHSA-[a-z0-9-]+/i.exec(via.url ?? '')?.[0] ?? String(via.source ?? 'unknown');
      findings.push({
        id,
        pkg: via.name ?? name,
        version: lockVersions.get(via.name ?? name) ?? lockVersions.get(name) ?? 'unknown',
        severity: via.severity,
        title: via.title,
      });
    }
  }
  if (status === 0 && findings.length > 0)
    throw new InfraError('npm audit exit 0 but high/critical advisories present (inconsistent)');
  if (status !== 0 && status !== 1) throw new InfraError(`npm audit exited ${status}`);
  if (status === 1 && findings.length === 0)
    throw new InfraError('npm audit exit 1 without a high/critical advisory ID (not a finding)');
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main('npm-audit', async () => {
    const target = targetFrom(process.argv.slice(2));
    if (!existsSync(join(target, 'package-lock.json')))
      throw new InfraError(`no package-lock.json in ${target}`);
    const r = exec('npm', ['audit', '--audit-level=high', '--include=dev', '--json'], {
      cwd: target,
    });
    const isFixture = target !== process.cwd();
    const name = isFixture ? 'npm-audit.fixture' : 'npm-audit';
    write(join(REPORT_DIR, `${name}.json`), r.stdout);
    write(join(REPORT_DIR, `${name}.status`), `${r.status}\n`);
    let report;
    try {
      report = JSON.parse(r.stdout);
    } catch {
      throw new InfraError(
        `npm audit output is not JSON (exit ${r.status}): ${r.stderr.slice(0, 200)}`,
      );
    }
    const lock = JSON.parse(readFileSync(join(target, 'package-lock.json'), 'utf8'));
    const lockVersions = Object.fromEntries(
      Object.entries(lock.packages ?? {})
        .filter(([k]) => k.startsWith('node_modules/'))
        .map(([k, v]) => [k.replace(/^.*node_modules\//, ''), v.version]),
    );
    const findings = classify({ status: r.status, report, lockVersions });
    const exceptions = isFixture ? [] : loadExceptions();
    const open = findings.filter(
      (f) => !isExcepted(exceptions, { ids: [f.id], pkg: f.pkg, version: f.version }),
    );
    for (const f of findings) {
      const excepted = !open.includes(f);
      process.stdout.write(
        `${excepted ? 'EXCEPTED' : 'FINDING'} advisory=${f.id} package=${f.pkg}@${f.version} severity=${f.severity}\n`,
      );
    }
    if (open.length > 0) {
      process.stdout.write(
        `FINDINGS (npm-audit): ${open.length} unexcepted high/critical advisory(ies); raw report ${join(REPORT_DIR, `${name}.json`)}\n`,
      );
      return EXIT.FINDINGS;
    }
    process.stdout.write(
      `npm-audit: clean at --audit-level=high --include=dev (${findings.length} excepted); raw status ${r.status}\n`,
    );
    return EXIT.CLEAN;
  });
}
