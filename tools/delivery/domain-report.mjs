import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function domainSources(dir = 'src/domain') {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) return domainSources(file);
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [file] : [];
    })
    .sort();
}
export function checkReport(report, files = domainSources()) {
  assert.equal(files.length > 0, true, 'empty domain scope');
  assert.deepEqual(Object.keys(report.files).sort(), files, 'full domain scope');
  const survivors = [];
  let killed = 0,
    total = 0,
    endpoint = false;
  for (const [name, file] of Object.entries(report.files)) {
    assert.equal(file.source, readFileSync(name, 'utf8'), 'report must match current source');
    const lines = file.source.split('\n');
    for (const mutant of file.mutants) {
      total++;
      assert.ok(
        ['Killed', 'Survived', 'NoCoverage'].includes(mutant.status),
        'unacceptable mutant status ' + mutant.status,
      );
      if (mutant.status === 'Killed') {
        killed++;
        if (
          name === 'src/domain/allocation.ts' &&
          mutant.replacement === 'block.startNs <= slot.endNs' &&
          lines.at(mutant.location.start.line - 1)?.includes('block.startNs < slot.endNs') &&
          mutant.killedBy?.length
        )
          endpoint = true;
      } else
        survivors.push({
          file: name,
          id: mutant.id,
          location: mutant.location,
          status: mutant.status,
          replacement: mutant.replacement,
        });
    }
  }
  assert.ok(total > 0, 'empty mutation report');
  console.log(JSON.stringify({ killed, total, score: (100 * killed) / total, survivors }, null, 2));
  assert.ok(killed * 100 >= total * 85, 'mutation score below 85');
  assert.ok(endpoint, 'interval endpoint mutant must have a killing test');
}

export function readDomainReport(dir) {
  const html = readFileSync(join(dir, 'mutation.html'), 'utf8');
  assert.ok(
    html.startsWith('<!DOCTYPE html>') &&
      html.includes('<mutation-test-report-app ') &&
      html.includes('app.report = ') &&
      html.trimEnd().endsWith('</html>'),
    'complete Stryker HTML report required',
  );
  return JSON.parse(readFileSync(join(dir, 'mutation.json'), 'utf8'));
}
