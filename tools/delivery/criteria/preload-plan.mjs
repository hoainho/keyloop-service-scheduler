import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { text } from './util.mjs';

const FORBIDDEN_FILES = [
  'scripts/preload-images.sh',
  'scripts/images',
  'tools/images.lock.json',
  'test/unit/preload-images.test.ts',
  'test/integration/preload-images.test.ts',
];
const COMMANDS = [
  'npm run test:unit -- test/unit/preload-images.test.ts -t T0-19',
  'bash scripts/preload-images.sh --verify-archive',
  'bash scripts/preload-images.sh --platform linux/arm64 --output reports/preload',
  'npm run test:integration -- test/integration/preload-images.test.ts -t T0-19',
];

/** T0-19: the preload helper is explicitly DEFERRED to T9 with the unchanged proof commands. */
export function validate(root) {
  const errors = [];
  const doc = text(root, 'docs/evidence/T0/preload-handoff.md', errors);
  if (doc !== null) {
    if (!/DEFERRED/.test(doc)) errors.push('handoff must state the helper is DEFERRED');
    if (!/\bT9\b/.test(doc)) errors.push('handoff must name T9 as the owner');
    if (!/owner/i.test(doc)) errors.push('handoff must name the owner');
    if (!/(timing|timebox|when)/i.test(doc)) errors.push('handoff must state timing');
    if (!/scope/i.test(doc)) errors.push('handoff must state scope');
    for (const command of COMMANDS)
      if (!doc.includes(command))
        errors.push(`handoff must preserve the proof command: ${command}`);
    if (!/not (executed|run|implemented)|deferral is not a green/i.test(doc))
      errors.push('handoff must say deferral is not an executed/green helper run');
    if (!/Ryuk/i.test(doc) || !/hosted/i.test(doc))
      errors.push('handoff must keep hosted default-Ryuk proof mandatory in T0');
  }
  for (const path of FORBIDDEN_FILES) {
    if (existsSync(join(root, path)))
      errors.push(`${path} must not exist in T0 (helper deferred, no prototype)`);
  }
  return errors;
}

export function good() {
  return {
    'docs/evidence/T0/preload-handoff.md': [
      '# Preload handoff',
      'Status: DEFERRED. Owner: T9. Scope: helper files. Timing: T9 demo prep.',
      'Deferral is not a green helper run; not executed here.',
      'Hosted CI proves default Ryuk in T0.',
      ...COMMANDS.map((c) => `- \`${c}\``),
    ].join('\n'),
  };
}

export const fixtures = {
  'missing-t9-handoff': {
    expect: /name T9 as the owner|must state the helper is DEFERRED|missing required file/,
    mutate(files) {
      delete files['docs/evidence/T0/preload-handoff.md'];
    },
  },
  'handoff-drops-proof-command': {
    expect: /must preserve the proof command/,
    mutate(files) {
      files['docs/evidence/T0/preload-handoff.md'] = files['docs/evidence/T0/preload-handoff.md']
        .split('\n')
        .filter((line) => !line.includes('npm run test:integration'))
        .join('\n');
    },
  },
  'prototype-present': {
    expect: /must not exist in T0/,
    mutate(files) {
      files['scripts/preload-images.sh'] = '#!/bin/sh\n';
    },
  },
};
