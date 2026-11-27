// Documentation contract check (delivery-only tooling; reviewers can skip it).
//   node tools/delivery/check-docs.mjs T1 [--fixture <id>]   real tree, or real tree after one sabotage
//   node tools/delivery/check-docs.mjs --self-test T1        each fixture must fail with its rule ID
// Fixtures sabotage an in-memory copy of the real files and run the SAME validate() as the real check.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const D = 'docs/system-design.md';
const ADR = 'docs/adr/';
const PARTS = ['Status', 'Context', 'Options', 'Decision', 'Consequences', 'Where to verify'];
// section <rule> | <heading keyword> | <terms>;  adr <file> | <terms>;  diagram <name> <first token>
const clients = ['docs/api/curl-examples.md', 'requests.http', 'scripts/demo.sh'];
const T2_DESIGN = 'docs/design/T2.md';
const SPEC = `
section T1-PROBLEM | business problem | protected core
section T1-WHY-REST | why rest | PostgreSQL
section T1-COMPONENTS | component roles | Adapters; Domain
section T1-DATA-FLOW | data flow | Booking; idempotency
section T1-TECH | justified technologies | Fastify; Mermaid
section T1-NFR-SLO | non-functional | SLO; p95; not measurements
section T1-CAPACITY | capacity assumptions | 640; 1,280; 40 writes; 22 of; 456 MiB; not measurements
section T1-CONSISTENCY | consistency and failure | READ COMMITTED; Lost response; DB down
section T1-TENANCY | tenancy | dealership; composite foreign keys; UK/EU; minimisation
section T1-ASSUMPTIONS | business assumptions | IANA; UTC; DST; skill; opening
section T1-SCALE-DMS | scale and dms | outbox; DMS
section T1-TIERS | scope tiers | Must; Should; Could; cut
section T1-DECISIONS | decision index | 0002; 0007
adr 0002-layering-and-postgres-authority | appt_bay_no_overlap; appt_technician_no_overlap; appt_vehicle_no_overlap; appt_duration_exact_ck; dealership_id; DURING-DIRECT-WRITE
adr 0003-tenant-and-privacy-boundary | composite foreign keys; dealership; Minimisation; UK/EU
adr 0004-transaction-idempotency-outbox | READ COMMITTED; AppointmentConfirmed; subject_id; first Should item to cut
adr 0005-calendar-and-nonoverlapping-slots | IANA; EQUAL-SKILL-TIE; SCARCE-SKILL-ORDER; Heuristic limit; no optimizer
adr 0006-reschedule-versioning | expectedVersion; COMMITTED-SINGLE-INTERVAL; new service-type UUID
adr 0007-observability-and-capacity | 500 ms; readiness; not measurements
diagram context flowchart
diagram container flowchart
diagram booking-sequence sequenceDiagram
`;
// <id> | <rule that must fire> | <file> | <from> | <to>   (no <from>: delete the file)
const T2_FIXTURES = `
missing-erd | T2-DIAGRAM-erd | docs/diagrams/erd.png
wrong-erd | T2-DIAGRAM-erd | docs/diagrams/erd.png
`;
const FIXTURE_SPEC = `
missing-capacity | T1-CAPACITY | ${D} | ## 9. Capacity assumptions | ## 9. Sizing
missing-tenancy-scope | T1-TENANCY | ${D} | ## 11. Tenancy | ## 11. Privacy
capacity-without-arithmetic | T1-CAPACITY | ${D} | 1,280 | many
missing-adr | T1-ADR-0006 | ${ADR}0006-reschedule-versioning.md
adr-without-consequences | T1-ADR-0004 | ${ADR}0004-transaction-idempotency-outbox.md | ## Consequences | ## Notes
adr0005-without-tie-fixture | T1-ADR-0005 | ${ADR}0005-calendar-and-nonoverlapping-slots.md | EQUAL-SKILL-TIE | TIE
adr0002-without-vehicle-constraint | T1-ADR-0002 | ${ADR}0002-layering-and-postgres-authority.md | appt_vehicle_no_overlap | x
missing-diagram-png | T1-DIAGRAM-container | docs/diagrams/container.png
diagram-not-embedded | T1-DIAGRAM-booking-sequence | ${D} | ![Booking sequence] | [Booking sequence]
broken-link | T1-LINK | ${D} | (adr/0001-private-repo-security.md) | (adr/0001-gone.md)
`;
const rows = (spec) =>
  spec
    .trim()
    .split('\n')
    .map((l) => l.split('|').map((c) => c.trim()));
const list = (s) => s.split(';').map((t) => t.trim());

function load() {
  const files = new Map(existsSync(join(ROOT, D)) ? [[D, readFileSync(join(ROOT, D))]] : []);
  for (const dir of ['docs/adr', 'docs/diagrams', 'docs/evidence/T1']) {
    for (const n of existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)) : [])
      files.set(`${dir}/${n}`, readFileSync(join(ROOT, dir, n)));
  }
  const meta = 'docs/evidence/T2/erd.json';
  if (task === 'T2' && existsSync(join(ROOT, meta)))
    files.set(meta, readFileSync(join(ROOT, meta)));
  if (task === 'T2' && existsSync(join(ROOT, T2_DESIGN)))
    files.set(T2_DESIGN, readFileSync(join(ROOT, T2_DESIGN)));
  if (task === 'T6') {
    for (const file of clients)
      if (existsSync(join(ROOT, file))) files.set(file, readFileSync(join(ROOT, file)));
  }
  return files;
}

function section(text, keyword) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('## ') && l.toLowerCase().includes(keyword));
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

// The SDD embeds each diagram on its own line, outside comments and code blocks.
function embeddedDiagrams(design) {
  const embeds = new Set();
  let fence = '';
  for (const line of design.replace(/<!--[^]*?(?:-->|$)/g, '').split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
    } else if (!fence) {
      const image = /^ {0,3}!\[[^\]\n]*\]\(((?:\.\.\/)?diagrams\/[\w-]+\.png)\)[ \t]*$/.exec(line);
      if (image) embeds.add(image[1]);
    }
  }
  return embeds;
}

function validate(files) {
  if (task === 'T6')
    return clients
      .filter((file) => !files.get(file)?.toString('utf8').trim())
      .map((file) => 'T6-CLIENT: missing or empty ' + file);
  const errors = [];
  const text = (rel) => files.get(rel)?.toString('utf8') ?? null;
  const design = text(D) ?? '';
  const embeds = embeddedDiagrams(task === 'T2' ? (text(T2_DESIGN) ?? '') : design);
  const lacks = (id, body, terms) =>
    terms.forEach((t) => body.includes(t) || errors.push(`${id}: lacks "${t}"`));
  if (!design) errors.push(`T1-DESIGN: ${D} is missing`);
  for (const [head, a, b] of rows(task === 'T2' ? 'diagram erd erDiagram' : SPEC)) {
    const [kind, name, kind2] = head.split(' ');
    if (kind === 'section') {
      const body = section(design, a ?? '');
      if (body === null) errors.push(`${name}: no "## ... ${a} ..." section in ${D}`);
      else lacks(name, body, list(b ?? ''));
    } else if (kind === 'adr') {
      const body = text(`${ADR}${name}.md`);
      if (body === null) errors.push(`T1-ADR-${name.slice(0, 4)}: ${ADR}${name}.md is missing`);
      else
        lacks(`T1-ADR-${name.slice(0, 4)}`, body, [
          ...PARTS.map((p) => `\n## ${p}\n`),
          ...list(a ?? ''),
        ]);
    } else {
      const id = `${task}-DIAGRAM-${name}`;
      const png = files.get(`docs/diagrams/${name}.png`);
      if (!text(`docs/diagrams/${name}.mmd`)?.trimStart().startsWith(kind2))
        errors.push(`${id}: ${name}.mmd missing or not a ${kind2}`);
      if (!embeds.has(task === 'T2' ? '../diagrams/erd.png' : `diagrams/${name}.png`))
        errors.push(`${id}: ${task === 'T2' ? T2_DESIGN : D} does not embed ${name}.png`);
      if (!png || png.length < 1000 || png.readUInt32BE(0) !== 0x89504e47)
        errors.push(`${id}: ${name}.png missing or not a PNG`);
    }
  }
  if (task === 'T2' && !design.includes('](design/T2.md)'))
    errors.push('T2-LINK: missing schema design from SDD');
  for (const f of ['README.md', 'genai-in-design.md']) {
    if (!files.has(`docs/evidence/T1/${f}`))
      errors.push(`T1-EVIDENCE: docs/evidence/T1/${f} is missing`);
  }
  for (const [rel, buf] of files) {
    for (const m of rel.endsWith('.md') ? buf.toString('utf8').matchAll(/\]\(([^)\s]+)\)/g) : []) {
      const href = m[1].split('#')[0];
      if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      const parts = rel.split('/').slice(0, -1);
      for (const seg of href.split('/')) {
        if (seg === '..') parts.pop();
        else if (seg !== '.') parts.push(seg);
      }
      const target = parts.join('/');
      if (!files.has(target) && !statSync(join(ROOT, target), { throwIfNoEntry: false })) {
        errors.push(`T1-LINK: ${rel} links to missing ${target}`);
      } else if (
        rel === 'docs/evidence/T1/README.md' &&
        target.endsWith('.txt') &&
        !(text(target) ?? readFileSync(join(ROOT, target), 'utf8')).trim()
      ) {
        errors.push(`T1-EVIDENCE: ${rel} links to empty ${target}`);
      }
    }
  }
  if (task === 'T2') {
    const meta = JSON.parse(text('docs/evidence/T2/erd.json') ?? '{}');
    for (const [file, expected] of [
      ['erd.mmd', meta.source_sha256],
      ['erd.png', meta.png_sha256],
    ]) {
      const data = files.get('docs/diagrams/' + file);
      if (!data || createHash('sha256').update(data).digest('hex') !== expected)
        errors.push('T2-DIAGRAM-erd: ' + file + ' does not match the reviewed render record');
    }
  }
  return errors;
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === 'T9') {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, ['tools/delivery/submission.mjs'], { stdio: 'inherit' });
  process.exit(0);
}
const [first, second, third] = args;
const task = first === '--self-test' ? second : first;
const FIXTURES = new Map(
  rows(
    task === 'T6'
      ? 'missing-client | T6-CLIENT | requests.http'
      : task === 'T2'
        ? T2_FIXTURES
        : FIXTURE_SPEC,
  ).map((r) => [r[0], r]),
);
function check(id) {
  const files = load();
  const [, , file, from, to] = FIXTURES.get(id) ?? [];
  if (id === 'wrong-erd') files.set(file, files.get('docs/diagrams/container.png'));
  else if (from === undefined) files.delete(file);
  else files.set(file, Buffer.from(files.get(file).toString('utf8').replaceAll(from, to)));
  return validate(files);
}

const out = (s) => process.stdout.write(`${s}\n`);
const validArgs =
  (first === '--self-test' && args.length === 2) ||
  (['T1', 'T2', 'T6'].includes(first) &&
    (args.length === 1 || (args.length === 3 && second === '--fixture' && FIXTURES.has(third))));
if (!['T1', 'T2', 'T6'].includes(task) || !validArgs) {
  process.stderr.write(
    `usage: check-docs.mjs T1|T2|T6 [--fixture <${[...FIXTURES.keys()].join('|')}>] | --self-test T1\n`,
  );
  process.exit(2);
} else if (first === '--self-test') {
  let bad = validate(load()).length;
  for (const [id, rule] of [...FIXTURES].map(([k, v]) => [k, v[1]])) {
    const errors = check(id);
    const ok = errors.some((e) => e.startsWith(`${rule}:`));
    bad += ok ? 0 : 1;
    out(
      `self-test --fixture ${id}: ${errors.length} error(s), expected ${rule} ${ok ? 'PASS' : 'FAIL'}`,
    );
  }
  process.exit(bad ? 1 : 0);
} else {
  const errors = third ? check(third) : validate(load());
  out(
    `docs:check ${task}${third ? ` --fixture ${third}` : ''}: ${errors.length ? 'FAILED' : 'OK'}`,
  );
  errors.forEach((e) => out(`  - ${e}`));
  process.exit(errors.length ? 1 : 0);
}
