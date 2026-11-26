// Semgrep OSS wrapper: pinned engine (project venv), live approved packs, SARIF kept as a
// private artifact only (never uploaded to code scanning).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, InfraError, REPORT_DIR, exec, main, sha256, targetFrom, write } from './lib.mjs';
import { ensureSemgrep, pins } from './install-tools.mjs';

/** Findings from a SARIF document (exported for tests). */
export function sarifFindings(sarif) {
  if (
    sarif === null ||
    typeof sarif !== 'object' ||
    !Array.isArray(sarif.runs) ||
    sarif.runs.length === 0
  ) {
    throw new InfraError('Semgrep SARIF has no runs (unrecognized output)');
  }
  const out = [];
  for (const run of sarif.runs) {
    for (const result of run.results ?? []) {
      out.push({
        rule: result.ruleId,
        file: result.locations?.[0]?.physicalLocation?.artifactLocation?.uri ?? '?',
        line: result.locations?.[0]?.physicalLocation?.region?.startLine ?? 0,
      });
    }
  }
  return out;
}

async function packProvenance() {
  const out = [];
  for (const pack of pins.semgrepPacks) {
    const url = `https://semgrep.dev/c/${pack}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      out.push({
        pack,
        url,
        fetchedAt: new Date().toISOString(),
        sha256: sha256(Buffer.from(await res.arrayBuffer())),
      });
    } catch (error) {
      throw new InfraError(`rule pack ${pack} unreachable: ${error.cause?.code ?? error.message}`);
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main('semgrep', async () => {
    const target = targetFrom(process.argv.slice(2));
    const isFixture = target !== process.cwd();
    const bin = ensureSemgrep();
    const sarifPath = join(REPORT_DIR, isFixture ? 'semgrep.fixture.sarif' : 'semgrep.sarif');
    write(sarifPath, '');
    const args = ['scan'];
    for (const pack of pins.semgrepPacks) args.push('--config', pack);
    args.push(
      '--metrics=off',
      '--error',
      '--sarif',
      '--output',
      sarifPath,
      isFixture ? target : '.',
    );
    const r = exec(bin, args, {
      env: { ...process.env, SEMGREP_SEND_METRICS: 'off', PYTHONIOENCODING: 'utf-8' },
    });
    write(
      join(REPORT_DIR, isFixture ? 'semgrep.fixture.status' : 'semgrep.status'),
      `${r.status}\n`,
    );
    if (r.status !== 0 && r.status !== 1) {
      throw new InfraError(`semgrep exited ${r.status}: ${(r.stderr || r.stdout).slice(-400)}`);
    }
    if (!existsSync(sarifPath) || readFileSync(sarifPath, 'utf8') === '')
      throw new InfraError(`semgrep exit ${r.status} without a SARIF report`);
    const sarif = JSON.parse(readFileSync(sarifPath, 'utf8'));
    const findings = sarifFindings(sarif);
    const version = exec(bin, ['--version']).stdout.trim();
    const provenance = {
      engine: `semgrep ${version}`,
      packs: await packProvenance(),
      sarifSha256: sha256(readFileSync(sarifPath)),
      generatedAt: new Date().toISOString(),
      note: 'live rule packs; hashes and timestamps are advisory evidence of what was fetched, not a timeless guarantee',
    };
    write(
      join(REPORT_DIR, isFixture ? 'semgrep.fixture.provenance.json' : 'semgrep.provenance.json'),
      `${JSON.stringify(provenance, null, 2)}\n`,
    );
    if (r.status === 1 && findings.length === 0)
      throw new InfraError('semgrep exit 1 without any finding in SARIF (not a finding)');
    if (r.status === 0 && findings.length > 0)
      throw new InfraError('semgrep exit 0 but SARIF lists findings (inconsistent)');
    for (const f of findings)
      process.stdout.write(`FINDING rule=${f.rule} at ${f.file}:${f.line}\n`);
    if (findings.length > 0) {
      process.stdout.write(
        `FINDINGS (semgrep): ${findings.length} finding(s); SARIF ${sarifPath} (private artifact)\n`,
      );
      return EXIT.FINDINGS;
    }
    process.stdout.write(
      `semgrep: clean with ${provenance.engine}, packs ${pins.semgrepPacks.join(', ')}\n`,
    );
    return EXIT.CLEAN;
  });
}
