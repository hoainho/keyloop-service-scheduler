// Security-only ESLint configuration used by `npm run security:eslint`. It applies the same
// reviewed rule policy (tools/delivery/security/eslint-rules.json) that eslint.config.mjs applies to lint.
import tseslint from 'typescript-eslint';
import { securityBlocks } from './eslint-policy.mjs';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/reports/**',
      '**/.tools/**',
      '**/docs/evidence/**',
    ],
  },
  { files: ['**/*.{ts,mts,cts}'], languageOptions: { parser: tseslint.parser } },
  ...securityBlocks,
];
