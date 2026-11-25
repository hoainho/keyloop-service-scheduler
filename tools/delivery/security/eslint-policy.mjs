// Builds the flat-config blocks for the reviewed security rule policy. Shared by
// eslint.config.mjs (lint) and eslint.security.config.mjs (security:eslint).
// The manifest stays at tools/security/eslint-rules.json (approved, discoverable path).
import { readFileSync } from 'node:fs';
import security from 'eslint-plugin-security';

const policy = JSON.parse(
  readFileSync(new URL('../../security/eslint-rules.json', import.meta.url), 'utf8'),
);

// A glob that could reach shipped source (src/**) or everything can never be exempted.
for (const { rule, files } of policy.exemptions) {
  if (!(rule in policy.rules)) throw new Error(`exemption for unknown rule ${rule}`);
  for (const glob of files) {
    if (glob.startsWith('*') || glob.startsWith('src') || glob.startsWith('scripts/**')) {
      throw new Error(`exemption glob ${glob} is not allowed`);
    }
  }
}

export const securityBlocks = [
  {
    files: ['**/*.{ts,mts,cts,js,mjs,cjs}'],
    plugins: { security },
    rules: policy.rules,
  },
  ...policy.exemptions.map(({ rule, files }) => ({
    files,
    rules: { [rule]: 'off' },
  })),
];
