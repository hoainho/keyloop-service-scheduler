// ESLint security gate over the reviewed rule list. Exit 1 only for real rule findings.
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, InfraError, main, targetFrom, exec, write, REPORT_DIR } from './lib.mjs';

/** Classify ESLint JSON output (exported for tests). */
export function classify(status, results) {
  if (!Array.isArray(results)) throw new InfraError('ESLint produced no JSON results');
  const findings = [];
  for (const file of results) {
    for (const m of file.messages) {
      if (m.ruleId === null || m.fatal)
        throw new InfraError(`ESLint could not analyse ${file.filePath}: ${m.message}`);
      if (String(m.ruleId).startsWith('security/')) {
        findings.push({ rule: m.ruleId, severity: m.severity, file: file.filePath, line: m.line });
      }
    }
  }
  if (status === 0 && findings.length > 0)
    throw new InfraError('ESLint exit 0 but findings present (inconsistent)');
  if (status !== 0 && status !== 1) throw new InfraError(`ESLint exited ${status}`);
  if (status === 1 && findings.length === 0)
    throw new InfraError('ESLint exit 1 without a security finding (not a finding)');
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main('eslint-security', async () => {
    const target = targetFrom(process.argv.slice(2));
    const root = new URL('../../..', import.meta.url).pathname;
    const config = join(root, 'tools/delivery/security/eslint.security.config.mjs');
    const r = exec(
      join(root, 'node_modules/.bin/eslint'),
      ['--config', config, '--no-config-lookup', '--max-warnings=0', '--format', 'json', '.'],
      { cwd: target },
    );
    write(
      join(
        REPORT_DIR,
        target === process.cwd() ? 'eslint-security.json' : 'eslint-security.fixture.json',
      ),
      r.stdout,
    );
    let results;
    try {
      results = JSON.parse(r.stdout);
    } catch {
      throw new InfraError(
        `ESLint output is not JSON (exit ${r.status}): ${r.stderr.slice(0, 300)}`,
      );
    }
    const findings = classify(r.status, results);
    for (const f of findings)
      process.stdout.write(
        `FINDING rule=${f.rule} at ${f.file.replace(realpathSync(target), '.')}:${f.line}\n`,
      );
    if (findings.length > 0) {
      process.stdout.write(`FINDINGS (eslint-security): ${findings.length} finding(s)\n`);
      return EXIT.FINDINGS;
    }
    process.stdout.write(
      'eslint-security: clean (all reviewed rules at error, --max-warnings=0)\n',
    );
    return EXIT.CLEAN;
  });
}
