// OSV lockfile wrapper (pinned binary). Exit semantics verified against the pinned version:
// 0 = no vulnerabilities, 1 = vulnerabilities found, 127 = error, 128 = no packages found.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, InfraError, REPORT_DIR, exec, main, targetFrom, write } from './lib.mjs';
import { isExcepted, loadExceptions } from './exceptions.mjs';
import { ensureOsv } from './install-tools.mjs';

/** Pure extraction of vulnerability tuples from an OSV JSON report (exported for tests). */
export function extract(report) {
  if (report === null || typeof report !== 'object' || !Array.isArray(report.results)) {
    throw new InfraError('OSV report has no results array (unrecognized report)');
  }
  const out = [];
  for (const result of report.results) {
    for (const pkg of result.packages ?? []) {
      const name = pkg.package?.name;
      const version = pkg.package?.version;
      for (const vuln of pkg.vulnerabilities ?? []) {
        out.push({ id: vuln.id, aliases: vuln.aliases ?? [], pkg: name, version });
      }
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main('osv', async () => {
    const target = targetFrom(process.argv.slice(2));
    const lockfile = join(target, 'package-lock.json');
    if (!existsSync(lockfile)) throw new InfraError(`no package-lock.json in ${target}`);
    const bin = await ensureOsv();
    const isFixture = target !== process.cwd();
    const name = isFixture ? 'osv.fixture' : 'osv';
    const out = join(REPORT_DIR, `${name}.json`);
    write(out, '');
    const r = exec(bin, [
      'scan',
      'source',
      `--lockfile=${lockfile}`,
      '--format',
      'json',
      '--output-file',
      out,
      '--verbosity',
      'error',
    ]);
    write(join(REPORT_DIR, `${name}.status`), `${r.status}\n`);
    if (r.status !== 0 && r.status !== 1) {
      throw new InfraError(
        `osv-scanner exited ${r.status} (127 error, 128 no packages): ${(r.stderr || r.stdout).slice(-300)}`,
      );
    }
    let report;
    try {
      report = JSON.parse(readFileSync(out, 'utf8'));
    } catch {
      throw new InfraError(`osv-scanner exit ${r.status} but ${out} is not a JSON report`);
    }
    const vulns = extract(report);
    if (r.status === 0 && vulns.length > 0)
      throw new InfraError('osv-scanner exit 0 but report lists vulnerabilities (inconsistent)');
    if (r.status === 1 && vulns.length === 0)
      throw new InfraError('osv-scanner exit 1 without any vulnerability ID (not a finding)');
    const exceptions = isFixture ? [] : loadExceptions();
    const open = [];
    for (const v of vulns) {
      const excepted = isExcepted(exceptions, {
        ids: [v.id, ...v.aliases],
        pkg: v.pkg,
        version: v.version,
      });
      process.stdout.write(
        `${excepted ? 'EXCEPTED' : 'FINDING'} advisory=${v.id} aliases=${v.aliases.join(',')} package=${v.pkg}@${v.version}\n`,
      );
      if (!excepted) open.push(v);
    }
    if (open.length > 0) {
      process.stdout.write(
        `FINDINGS (osv): ${open.length} unexcepted vulnerability(ies); raw report ${out}\n`,
      );
      return EXIT.FINDINGS;
    }
    process.stdout.write(`osv: clean (${vulns.length} excepted); raw status ${r.status}\n`);
    return EXIT.CLEAN;
  });
}
