// Renders every docs/diagrams/*.mmd to a PNG with the pinned official Mermaid CLI (real parser, real browser).
//   node tools/delivery/render-diagrams.mjs T1 [--out <dir>] [--fixture unterminated-label]
// Delivery-only tooling; needs `npm ci --prefix tools/delivery` first. Exit 1 when any diagram fails to parse or
// render, so the red and the green run through the same code path. Each diagram is bounded to 60 seconds.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const SOURCE = join(ROOT, 'docs/diagrams');
const LIMIT_MS = 60_000;
// Fixture id -> [diagram to sabotage, mutation]. An unterminated quoted label is a genuine Mermaid parse error.
const FIXTURES = new Map([
  ['unterminated-label', ['context.mmd', (src) => `${src}\n    Broken["unterminated\n`]],
]);

let run;
try {
  ({ run } = await import('@mermaid-js/mermaid-cli'));
} catch {
  process.stderr.write(
    'render-diagrams: Mermaid CLI not installed; run `npm ci --prefix tools/delivery` first\n',
  );
  process.exit(2);
}

function pngSize(file) {
  const buf = readFileSync(file);
  if (buf.length < 1000 || buf.readUInt32BE(0) !== 0x89504e47)
    throw new Error('output is not a PNG');
  return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}, ${buf.length} bytes`;
}

async function render(name, srcDir, outDir) {
  const out = join(outDir, name.replace('.mmd', '.png'));
  const config = process.env.CI ? { args: ['--no-sandbox'] } : {}; // hosted Ubuntu blocks Chrome's user-namespace sandbox
  const timer = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`timed out after ${LIMIT_MS} ms`)), LIMIT_MS).unref(),
  );
  await Promise.race([
    run(join(srcDir, name), out, {
      quiet: true,
      outputFormat: 'png',
      puppeteerConfig: config,
      parseMMDOptions: {
        viewport: { width: 800, height: 600, deviceScaleFactor: 2 },
        backgroundColor: 'white',
      },
    }),
    timer,
  ]);
  return pngSize(out);
}

const argv = process.argv.slice(2);
if (argv[0] !== 'T1') {
  process.stderr.write('usage: render-diagrams.mjs T1 [--fixture <id>]\n');
  process.exit(2);
}
const fixture = argv.includes('--fixture') ? argv[argv.indexOf('--fixture') + 1] : undefined;
if (fixture !== undefined && !FIXTURES.has(fixture)) {
  process.stderr.write(
    `unknown fixture ${fixture}; available: ${[...FIXTURES.keys()].join(', ')}\n`,
  );
  process.exit(2);
}
let srcDir = SOURCE;
let outDir = argv.includes('--out') ? resolve(argv[argv.indexOf('--out') + 1]) : SOURCE;
mkdirSync(outDir, { recursive: true });
const scratch = fixture ? mkdtempSync(join(tmpdir(), 'keyloop-diagrams-')) : undefined;
if (scratch) {
  srcDir = outDir = scratch;
  for (const name of readdirSync(SOURCE).filter((n) => n.endsWith('.mmd'))) {
    const [target, mutate] = FIXTURES.get(fixture);
    const src = readFileSync(join(SOURCE, name), 'utf8');
    writeFileSync(join(scratch, name), name === target ? mutate(src) : src);
  }
}
const names = readdirSync(srcDir)
  .filter((n) => n.endsWith('.mmd'))
  .sort();
let failed = names.length === 0;
for (const name of names) {
  try {
    process.stdout.write(`rendered ${name}: ${await render(name, srcDir, outDir)}\n`);
  } catch (err) {
    failed = true;
    process.stdout.write(
      `FAILED ${name}: ${String(err instanceof Error ? err.message : err)
        .split('\n')
        .slice(0, 4)
        .join(' | ')}\n`,
    );
  }
}
if (scratch) rmSync(scratch, { recursive: true, force: true });
if (names.length === 0) process.stdout.write('FAILED: no .mmd sources found\n');
process.stdout.write(
  `diagrams:render T1${fixture ? ` --fixture ${fixture}` : ''}: ${failed ? 'FAILED' : `OK, ${names.length} diagrams`}\n`,
);
process.exit(failed ? 1 : 0);
