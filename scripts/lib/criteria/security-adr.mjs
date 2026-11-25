import { text } from './util.mjs';
import { checkLinks } from './agents.mjs';

const SECTIONS = ['status', 'context', 'options', 'decision', 'consequences', 'linked tests'];

/** T0-18 (decision half): ADR 0001 records the approved private-repo security decision. */
export function validate(root) {
  const errors = [];
  const adr = text(root, 'docs/adr/0001-private-repo-security.md', errors);
  if (adr === null) return errors;
  const headings = adr
    .split('\n')
    .filter((line) => line.startsWith('## '))
    .map((line) => line.slice(3).trim().toLowerCase());
  for (const section of SECTIONS) {
    if (!headings.includes(section)) errors.push(`ADR 0001 is missing the "${section}" section`);
  }
  const needs = [
    [/CodeQL pending public visibility/, 'record "CodeQL pending public visibility"'],
    [/Semgrep/, 'name Semgrep'],
    [/npm audit/i, 'name npm audit'],
    [/OSV/, 'name OSV'],
    [/ESLint/, 'name ESLint security'],
    [/exceptions\.json/, 'reference security/exceptions.json'],
    [
      /does not (approve|imply)[^.]*visibility|no visibility change|visibility (is )?not changed/i,
      'state that no visibility change is implied',
    ],
    [/entitlement/i, 'state that the 403 is not read as entitlement'],
    [/Nho/, 'attribute the approval'],
  ];
  for (const [pattern, label] of needs)
    if (!pattern.test(adr)) errors.push(`ADR 0001 must ${label}`);
  checkLinks(root, 'docs/adr/0001-private-repo-security.md', adr, errors);
  return errors;
}

export function good() {
  return {
    'docs/adr/0001-private-repo-security.md': [
      '# 0001 Private repo security',
      '## Status',
      'Accepted by Nho.',
      '## Context',
      'Code scanning returned 403; this is not read as entitlement.',
      '## Options',
      'CodeQL, OSS suite.',
      '## Decision',
      'Semgrep, npm audit, OSV, ESLint security block; security/exceptions.json empty. CodeQL pending public visibility. No visibility change is implied.',
      '## Consequences',
      'Live packs drift.',
      '## Linked tests',
      'check-bootstrap codeql.',
    ].join('\n'),
  };
}

export const fixtures = {
  'missing-codeql-pending-note': {
    expect: /CodeQL pending public visibility/,
    mutate(files) {
      files['docs/adr/0001-private-repo-security.md'] = files[
        'docs/adr/0001-private-repo-security.md'
      ].replace('CodeQL pending public visibility.', 'CodeQL later.');
    },
  },
  'missing-consequences': {
    expect: /missing the "consequences" section/,
    mutate(files) {
      files['docs/adr/0001-private-repo-security.md'] = files[
        'docs/adr/0001-private-repo-security.md'
      ].replace('## Consequences', '## Notes');
    },
  },
};
