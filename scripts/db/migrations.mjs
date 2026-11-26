// Only reviewed, packaged SQL can be executed by the CLI. Extend this manifest with each
// new migration pair. Unexpected directory entries, including symlinks, fail closed.
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { catalogNames } from './seed.mjs';
export const domain = [...catalogNames, 'appointments', 'outbox_events'].sort();
async function shippedFiles() {
  const root = resolve(import.meta.dirname, '../../migrations');
  const readers = new Map([
    [
      '0003-appointment-revisions.up.sql',
      () => readFile(resolve(root, '0003-appointment-revisions.up.sql')),
    ],
    [
      '0003-appointment-revisions.down.sql',
      () => readFile(resolve(root, '0003-appointment-revisions.down.sql')),
    ],
    ['0002-idempotency.up.sql', () => readFile(resolve(root, '0002-idempotency.up.sql'))],
    ['0002-idempotency.down.sql', () => readFile(resolve(root, '0002-idempotency.down.sql'))],
    ['0001-scheduler.up.sql', () => readFile(resolve(root, '0001-scheduler.up.sql'))],
    ['0001-scheduler.down.sql', () => readFile(resolve(root, '0001-scheduler.down.sql'))],
  ]);
  const entries = await readdir(root, { withFileTypes: true });
  return Promise.all(
    entries.map(async (entry) => {
      const read = readers.get(entry.name);
      if (!read || !entry.isFile()) throw new Error('MIGRATION_ORDER: unexpected migration file');
      return { name: entry.name, data: await read() };
    }),
  );
}
export async function loadFiles(source = shippedFiles) {
  const migrations = new Map();
  for (const entry of await source()) {
    const match = /^(([0-9]{4})-[a-z0-9-]+)\.(up|down)\.sql$/.exec(entry.name);
    if (!match) throw new Error('MIGRATION_ORDER: invalid filename');
    const [, name, prefix, direction] = match,
      id = Number(prefix);
    const m = migrations.get(id) ?? { id, name };
    if (m.name !== name || Object.hasOwn(m, direction))
      throw new Error('MIGRATION_ORDER: duplicate id or direction');
    Object.assign(m, {
      [direction]: entry.data.toString('utf8'),
      [direction + '_sha256']: createHash('sha256').update(entry.data).digest('hex'),
    });
    migrations.set(id, m);
  }
  const result = [...migrations.values()].sort((a, b) => a.id - b.id);
  if (!result.length || result.some((m, i) => m.id !== i + 1 || !m.up || !m.down))
    throw new Error('MIGRATION_ORDER: missing migration or pair');
  return result;
}
export const bootstrap = `CREATE TABLE IF NOT EXISTS public.schema_migrations (
 id integer PRIMARY KEY CHECK (id>0),name text NOT NULL UNIQUE CHECK(name ~ '^[0-9]{4}-[a-z0-9-]+$'),
 up_sha256 text NOT NULL CHECK (up_sha256 ~ '^[0-9a-f]{64}$'),down_sha256 text NOT NULL CHECK (down_sha256 ~ '^[0-9a-f]{64}$'),
 applied_at timestamptz NOT NULL DEFAULT transaction_timestamp() CHECK(isfinite(applied_at)))`;
export async function record(c, m) {
  await c.query(
    'INSERT INTO public.schema_migrations (id,name,up_sha256,down_sha256) VALUES ($1,$2,$3,$4)',
    [m.id, m.name, m.up_sha256, m.down_sha256],
  );
}

export async function transaction(c, work) {
  await c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  try {
    await work();
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}
export async function inspect(c) {
  // Exclude extension-owned relations, including any installed before migration 0001.
  const { rows } =
    await c.query(`SELECT relname FROM pg_catalog.pg_class r WHERE relnamespace='public'::regnamespace
 AND relkind IN ('r','p','f','v','m') AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
 WHERE d.classid='pg_class'::regclass AND d.objid=r.oid AND d.deptype='e') ORDER BY relname COLLATE "C"`);
  return rows.map((row) => row.relname);
}
export function validateApplied(applied, files) {
  for (const [index, row] of applied.entries()) {
    const file = files.at(index);
    if (row.id !== index + 1 || !file || row.name !== file.name)
      throw new Error('MIGRATION_ORDER: unexpected ledger or missing file');
    if (row.up_sha256 !== file.up_sha256 || row.down_sha256 !== file.down_sha256)
      throw new Error('MIGRATION_CHECKSUM_MISMATCH');
  }
}
