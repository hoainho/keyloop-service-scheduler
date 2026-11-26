import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { json, text } from './util.mjs';

/** T0-14 (static half): pinned engine/hashes/packs, wrapper flags, SARIF artifact-only, provenance. */
export function validate(root) {
  const errors = [];
  const lock = json(root, 'tools/delivery/security/tools.lock.json', errors);
  if (lock) {
    if (!/^\d+\.\d+\.\d+$/.test(lock.semgrep?.version ?? ''))
      errors.push('semgrep version must be pinned exactly');
    const want = ['p/typescript', 'p/nodejs', 'p/owasp-top-ten'];
    if (JSON.stringify(lock.semgrepPacks) !== JSON.stringify(want))
      errors.push(`semgrep packs must be exactly ${want.join(', ')}`);
    for (const [platform, a] of Object.entries(lock['osv-scanner']?.artifacts ?? {})) {
      if (!/^[0-9a-f]{64}$/.test(a.sha256 ?? ''))
        errors.push(`osv-scanner ${platform} needs a sha256`);
    }
    if (!/^\d+\.\d+\.\d+$/.test(lock['osv-scanner']?.version ?? ''))
      errors.push('osv-scanner version must be pinned exactly');
  }
  const reqs = text(root, 'tools/delivery/security/semgrep-requirements.txt', errors);
  if (reqs !== null) {
    const pinned = [...reqs.matchAll(/^([A-Za-z0-9_.-]+)==\S+/gm)];
    if (pinned.length === 0) errors.push('semgrep requirements must pin packages');
    const blocks = reqs
      .split(/^(?=[A-Za-z0-9_.-]+==)/m)
      .filter((b) => /^[A-Za-z0-9_.-]+==/.test(b));
    for (const block of blocks) {
      if (!/--hash=sha256:[0-9a-f]{64}/.test(block))
        errors.push(`requirement without hash: ${block.split(/\s/)[0]}`);
    }
    if (
      lock &&
      !reqs.split('\n').some((line) => line.startsWith(`semgrep==${lock.semgrep.version} `))
    ) {
      errors.push('requirements semgrep version differs from the lock');
    }
  }
  const wrapper = text(root, 'tools/delivery/security/semgrep.mjs', errors);
  if (wrapper !== null) {
    for (const flag of ["'--metrics=off'", "'--error'", "'--sarif'", "'--output'"]) {
      if (!wrapper.includes(flag)) errors.push(`wrapper must pass ${flag.replaceAll("'", '')}`);
    }
    if (/upload-sarif|code-scanning/.test(wrapper))
      errors.push('SARIF must stay an artifact, never uploaded to code scanning');
  }
  const prov = join(root, 'reports/security/semgrep.provenance.json');
  if (existsSync(prov)) {
    const p = JSON.parse(readFileSync(prov, 'utf8'));
    if (lock && p.engine !== `semgrep ${lock.semgrep.version}`)
      errors.push(`provenance engine ${p.engine} differs from the pin`);
    if (
      !Array.isArray(p.packs) ||
      p.packs.length !== 3 ||
      p.packs.some((x) => !/^[0-9a-f]{64}$/.test(x.sha256 ?? '') || !x.fetchedAt)
    )
      errors.push('provenance must record three packs with hash and fetch time');
    const sarif = join(root, 'reports/security/semgrep.sarif');
    if (!existsSync(sarif)) errors.push('provenance exists but SARIF artifact is missing');
    else if (createHash('sha256').update(readFileSync(sarif)).digest('hex') !== p.sarifSha256)
      errors.push('SARIF hash differs from provenance');
  }
  return errors;
}

export function good() {
  return {
    'tools/delivery/security/tools.lock.json': JSON.stringify({
      'osv-scanner': {
        version: '2.7.1',
        artifacts: { 'darwin-arm64': { sha256: 'a'.repeat(64) } },
      },
      semgrep: { version: '1.187.0' },
      semgrepPacks: ['p/typescript', 'p/nodejs', 'p/owasp-top-ten'],
    }),
    'tools/delivery/security/semgrep-requirements.txt': `semgrep==1.187.0 \\\n    --hash=sha256:${'b'.repeat(64)}\nattrs==26.1.0 \\\n    --hash=sha256:${'c'.repeat(64)}\n`,
    'tools/delivery/security/semgrep.mjs':
      "args.push('--metrics=off', '--error', '--sarif', '--output');\n",
  };
}

export const fixtures = {
  'unhashed-requirement': {
    expect: /requirement without hash: idna/,
    mutate(files) {
      files['tools/delivery/security/semgrep-requirements.txt'] += 'idna==3.0\n';
    },
  },
  'wrong-packs': {
    expect: /packs must be exactly/,
    mutate(files) {
      const lock = JSON.parse(files['tools/delivery/security/tools.lock.json']);
      lock.semgrepPacks = ['p/typescript'];
      files['tools/delivery/security/tools.lock.json'] = JSON.stringify(lock);
    },
  },
  'missing-error-flag': {
    expect: /wrapper must pass --error/,
    mutate(files) {
      files['tools/delivery/security/semgrep.mjs'] =
        "args.push('--metrics=off', '--sarif', '--output');\n";
    },
  },
};
