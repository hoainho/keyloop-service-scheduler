// Real pinned official mmdc CLI; delivery-only, never imported by the product.
// node tools/delivery/render-diagrams.mjs T1|T2 [--out <dir>] [--fixture unterminated-label]
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = join(ROOT, 'docs/diagrams');
const CLI = fileURLToPath(
  new URL('./node_modules/@mermaid-js/mermaid-cli/src/cli.js', import.meta.url),
);
const argv = process.argv.slice(2);
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const fixture = option('--fixture');
const task = argv[0];
const names =
  task === 'T2' ? ['erd.mmd'] : ['booking-sequence.mmd', 'container.mmd', 'context.mmd'];
if (
  !['T1', 'T2'].includes(task) ||
  (argv.includes('--fixture') && fixture !== 'unterminated-label')
) {
  console.error('usage: render-diagrams.mjs T1|T2 [--out <dir>] [--fixture unterminated-label]');
  process.exit(2);
}
if (!existsSync(CLI)) {
  console.error('Mermaid CLI missing: run npm ci --prefix tools/delivery');
  process.exit(2);
}
const scratch = mkdtempSync(join(tmpdir(), 'keyloop-diagrams-'));
const out = fixture ? scratch : resolve(option('--out') ?? SOURCE);
mkdirSync(out, { recursive: true });
const config = join(scratch, 'puppeteer.json');
// Ubuntu CI restricts unprivileged Chrome user namespaces; only trusted repo-owned diagrams run here.
writeFileSync(config, JSON.stringify(process.env.CI ? { args: ['--no-sandbox'] } : {}));
let failed = false;
try {
  const inventory = readdirSync(SOURCE)
    .filter((n) => n.endsWith('.mmd') && (task !== 'T1' || n !== 'erd.mmd'))
    .sort();
  if (task === 'T1' && inventory.join(',') !== names.join(','))
    throw new Error('T1 expects exactly its 3 named diagrams');
  for (const name of names) {
    let input = join(SOURCE, name);
    if (fixture && (name === 'context.mmd' || name === 'erd.mmd')) {
      input = join(scratch, name);
      writeFileSync(
        input,
        `${readFileSync(join(SOURCE, name), 'utf8')}\n    Broken["unterminated\n`,
      );
    }
    const output = join(out, name.replace('.mmd', '.png'));
    const result = spawnSync(
      process.execPath,
      [CLI, '-q', '-i', input, '-o', output, '-s', '2', '-b', 'white', '-p', config],
      { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' },
    );
    if (result.status !== 0 || result.error) {
      failed = true;
      console.error(
        `FAILED ${name}: ${result.error?.message ?? result.stderr.trim().split('\n').slice(0, 6).join(' | ')}`,
      );
      continue;
    }
    const png = readFileSync(output);
    if (png.length < 1000 || png.readUInt32BE(0) !== 0x89504e47)
      throw new Error(`${name}: not a PNG`);
    console.log(
      `rendered ${name}: ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}, ${png.length} bytes`,
    );
  }
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  `diagrams:render ${task}${fixture ? ` --fixture ${fixture}` : ''}: ${failed ? 'FAILED' : task === 'T1' ? 'OK, 3 diagrams' : 'OK, 1 diagram'}`,
);
process.exitCode = failed ? 1 : 0;
