// Creates artificial vulnerable fixtures in an isolated, caller-owned directory:
//   node tools/delivery/security/create-fixtures.mjs --output <dir>
// Fixtures are never installed into the application and never shipped.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { insideRoots } from '../safe-path.mjs';

const i = process.argv.indexOf('--output');
if (i === -1 || !process.argv[i + 1]) {
  process.stderr.write('usage: create-fixtures.mjs --output <dir>\n');
  process.exit(2);
}
const out = resolve(process.argv[i + 1]);

const files = {
  'semgrep/app.js': [
    "const express = require('express');",
    "const jwt = require('jsonwebtoken');",
    'const app = express();',
    "app.get('/token', (req, res) => {",
    "  res.send(jwt.sign({ sub: req.query.sub }, 'hardcoded-secret'));",
    '});',
    '',
  ].join('\n'),
  'eslint/bad.js': 'export const run = (code) => eval(code);\n',
};
const lockProject = JSON.stringify(
  {
    name: 'vulnerable-fixture',
    version: '1.0.0',
    private: true,
    dependencies: { lodash: '4.17.20' },
  },
  null,
  2,
);

for (const [path, content] of Object.entries(files)) {
  const target = insideRoots(join(out, path), [out]);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
for (const dir of ['audit', 'osv']) {
  mkdirSync(insideRoots(join(out, dir), [out]), { recursive: true });
  writeFileSync(insideRoots(join(out, dir, 'package.json'), [out]), `${lockProject}\n`);
  const r = spawnSync(
    'npm',
    ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: join(out, dir), encoding: 'utf8', timeout: 180_000 },
  );
  if (r.status !== 0) {
    process.stderr.write(
      `fixture setup failed (npm lockfile generation for ${dir}): ${(r.stderr || '').slice(-300)}\n`,
    );
    process.exit(3);
  }
}
process.stdout.write(
  `fixtures created: semgrep audit osv eslint (expected: semgrep javascript.jsonwebtoken.security.jwt-hardcode.hardcoded-jwt-secret, npm audit GHSA-35jh-r3h4-6jhm, OSV GHSA-35jh-r3h4-6jhm, eslint security/detect-eval-with-expression)\n`,
);
