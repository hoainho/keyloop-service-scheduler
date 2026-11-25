// Builds the flat-config blocks for the reviewed security rule policy. Shared by
// eslint.config.mjs (lint) and eslint.security.config.mjs (security:eslint).
import { readFileSync } from 'node:fs';
import security from 'eslint-plugin-security';

const policy = JSON.parse(readFileSync(new URL('./eslint-rules.json', import.meta.url), 'utf8'));
const exempt = new Set(Object.keys(policy.toolingExemptions));
const toolingRules = Object.fromEntries(
  Object.entries(policy.rules).filter(([name]) => !exempt.has(name)),
);

export const securityBlocks = [
  { files: policy.scopes.tooling, plugins: { security }, rules: toolingRules },
  // Later block wins: shipped source gets the complete list, no exemptions.
  { files: policy.scopes.shipped, plugins: { security }, rules: policy.rules },
];
