// One session owns the advisory lock and all transactions for a command.
import pg from 'pg';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  bootstrap,
  loadFiles,
  record,
  domain,
  inspect,
  validateApplied,
  transaction,
} from './db/migrations.mjs';
import { catalogNames, checkCatalog, seedRows } from './db/seed.mjs';

const business = ['appointments', 'outbox_events', 'idempotency_keys', 'appointment_revisions'];
function targetOptions({ command, url, disposable, expectedDatabase, ownerRun, steps }) {
  if (!['up', 'seed', 'down'].includes(command)) throw new Error('DB_COMMAND_REQUIRED');
  if (command === 'down' && (!Number.isSafeInteger(steps) || steps < 1))
    throw new Error('DB_DISPOSABLE_FLAGS_REQUIRED');
  if (command === 'up') {
    if (!url) throw new Error('DATABASE_URL_REQUIRED');
    return { connectionString: url };
  }
  if (process.env.NODE_ENV === 'production') throw new Error('DB_PRODUCTION_REFUSED');
  if (!disposable || !expectedDatabase || !ownerRun || !/^[a-zA-Z0-9_-]+$/.test(ownerRun))
    throw new Error('DB_DISPOSABLE_FLAGS_REQUIRED');
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error('DB_TARGET_NOT_LOOPBACK');
  }
  if (
    !['postgresql:', 'postgres:'].includes(target.protocol) ||
    !['127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.search ||
    target.hash ||
    !target.pathname.slice(1)
  )
    throw new Error('DB_TARGET_NOT_LOOPBACK');
  // Supply the validated endpoint directly to pg so URI or environment options cannot redirect it.
  return {
    host: target.hostname === '[::1]' ? '::1' : target.hostname,
    port: Number(target.port || 5432),
    database: decodeURIComponent(target.pathname.slice(1)),
    user: decodeURIComponent(target.username),
    password: decodeURIComponent(target.password),
  };
}
async function confirmOwner(c, options) {
  if (options.command === 'up') return;
  const {
    rows: [target],
  } = await c.query(
    "SELECT datname,pg_catalog.shobj_description(oid,'pg_database') marker FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()",
  );
  if (target.datname !== options.expectedDatabase) throw new Error('DB_NAME_MISMATCH');
  if (!target.marker) throw new Error('DB_OWNER_MARKER_MISSING');
  if (target.marker !== 'keyloop.test.owner=' + options.ownerRun)
    throw new Error('DB_OWNER_MARKER_MISMATCH');
}
async function lockTables(c, names, mode) {
  await c.query(
    `LOCK TABLE ${names.map((n) => 'public.' + pg.escapeIdentifier(n)).join(', ')} IN ${mode} MODE`,
  );
}
// Refuse unrecognized relations. Known future business tables join the lock set only
// when their owning migration actually appears in this database's verified ledger.
async function ownedTables(c, applied) {
  const names = new Set(applied.map((m) => m.name));
  const expected = [...(applied.length ? domain : [])];
  if (names.has('0002-idempotency')) expected.push('idempotency_keys');
  if (names.has('0003-appointment-revisions')) expected.push('appointment_revisions');
  const actual = await inspect(c);
  if (
    !actual.includes('schema_migrations') ||
    actual.length !== expected.length + 1 ||
    expected.some((t) => !actual.includes(t))
  )
    throw new Error('DB_UNEXPECTED_TABLES');
  return actual.filter((t) => t !== 'schema_migrations');
}
async function execute(c, options) {
  const { command, steps, migrationSource } = options;
  const files = await loadFiles(migrationSource);
  const tables = await inspect(c);
  if (!tables.includes('schema_migrations')) {
    if (tables.length || command !== 'up') throw new Error('DB_UNEXPECTED_TABLES');
    await transaction(c, () => c.query(bootstrap));
  }
  const applied = (await c.query('SELECT * FROM public.schema_migrations ORDER BY id')).rows;
  validateApplied(applied, files);
  await ownedTables(c, applied);
  if (command === 'up') {
    for (const m of files.slice(applied.length)) {
      await transaction(c, async () => {
        await c.query(m.up);
        await record(c, m);
      });
    }
  } else if (command === 'seed') {
    if (!applied.length) throw new Error('DB_SCHEMA_REQUIRED');
    await transaction(c, async () => {
      await lockTables(c, catalogNames, 'SHARE ROW EXCLUSIVE');
      await confirmOwner(c, options);
      if ((await checkCatalog(c)) === 'empty') await seedRows(c);
    });
  } else {
    if (steps > applied.length) throw new Error('MIGRATION_STEPS_EXCEED_LEDGER');
    for (const m of files.slice(applied.length - steps, applied.length).reverse()) {
      await transaction(c, async () => {
        const existing = await ownedTables(c, applied.slice(0, m.id));
        await lockTables(c, existing, 'ACCESS EXCLUSIVE');
        await confirmOwner(c, options);
        const populated = [];
        for (const name of business.filter((t) => existing.includes(t))) {
          if ((await c.query(`SELECT 1 FROM public.${pg.escapeIdentifier(name)} LIMIT 1`)).rowCount)
            populated.push(name);
        }
        if (populated.length) throw new Error('DB_BUSINESS_ROWS: ' + populated.join(','));
        await checkCatalog(c);
        await c.query(m.down);
        await c.query('DELETE FROM public.schema_migrations WHERE id=$1', [m.id]);
      });
    }
  }
  return (await c.query('SELECT id,name FROM public.schema_migrations ORDER BY id')).rows;
}
export async function runCommand(options) {
  const connection = targetOptions(options);
  const c = new pg.Client({
    ...connection,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
    lock_timeout: 5000,
    application_name: 'keyloop-migration',
    options: '-c search_path=pg_catalog,public',
  });
  let expired = false,
    locked = false;
  const timer = setTimeout(() => {
    expired = true;
    void c.end().catch(() => {});
  }, 60000);
  c.on('error', () => {}); // The active query rejects on session loss.
  try {
    await c.connect();
    await c.query(
      "SET search_path TO pg_catalog,public; SET statement_timeout='30s'; SET lock_timeout='5s'",
    );
    await confirmOwner(c, options);
    await c.query('SELECT pg_catalog.pg_advisory_lock(1263292240,2)');
    locked = true;
    await confirmOwner(c, options);
    return await execute(c, options);
  } catch (e) {
    if (expired) throw new Error('DB_RUN_DEADLINE', { cause: e });
    if (locked) {
      const state = await c
        .query('SELECT id FROM public.schema_migrations ORDER BY id')
        .catch(() => undefined);
      if (state)
        e.message += '; applied migration IDs: ' + JSON.stringify(state.rows.map((row) => row.id));
    }
    throw e;
  } finally {
    try {
      if (locked && !expired) await c.query('SELECT pg_catalog.pg_advisory_unlock(1263292240,2)');
    } finally {
      clearTimeout(timer);
      await c.end();
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: {
        steps: { type: 'string' },
        disposable: { type: 'boolean' },
        'expected-database': { type: 'string' },
        'owner-run': { type: 'string' },
      },
    });
    if (positionals.length !== 1) throw new Error('DB_COMMAND_REQUIRED');
    const rows = await runCommand({
      command: positionals[0],
      url: process.env.DATABASE_URL,
      steps: Number(values.steps),
      disposable: values.disposable,
      expectedDatabase: values['expected-database'],
      ownerRun: values['owner-run'],
    });
    console.log('Applied migrations:', JSON.stringify(rows));
  } catch (e) {
    console.error(e.code ?? 'DB_ERROR', e.message);
    process.exitCode = 1;
  }
}
