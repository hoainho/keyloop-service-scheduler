import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { securityBlocks } from './tools/security/eslint-policy.mjs';

export default defineConfig(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'reports/**',
      '.tools/**',
      'docs/evidence/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  { files: ['**/*.{ts,mts,cts,js,mjs,cjs}'], languageOptions: { globals: { ...globals.node } } },
  ...securityBlocks,
);
