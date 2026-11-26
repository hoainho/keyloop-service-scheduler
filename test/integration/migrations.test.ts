import pg from 'pg';
import { expect, it, afterEach } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApplicationPool, createReadinessPool } from '../../src/adapters/postgres.js';
import { RUN_ID } from '../helpers/pg-fixture.js';
import {
  canonical,
  envelope,
  insert,
  observeBlock,
  rejected,
  suite,
} from '../helpers/schema-fixture.js';
import { runCommand } from '../../scripts/db.mjs';
const f = suite(false);
const scratch: string[] = [];
afterEach(async () => {
  for (const dir of scratch.splice(0)) await rm(dir, { recursive: true, force: true });
});
const run = (
  command: string,
  { directory, ...extra }: { directory?: string; steps?: number } = {},
) =>
  runCommand({
    command,
    url: f.url,
    disposable: true,
    expectedDatabase: f.db,
    ownerRun: RUN_ID,
    steps: 1,
    migrationSource: directory
      ? async () =>
          Promise.all(
            (await readdir(directory)).map(async (name) => ({
              name,
              data: await readFile(join(directory, name)),
            })),
          )
      : undefined,
    ...extra,
  }).catch((error) => {
    console.log(
      'observed runner failure',
      error.code ?? 'policy',
      error.constraint ?? '',
      error.message,
    );
    throw error;
  });
const exec = promisify(execFile);
async function cli(command: string, flags: string[] = [], url = f.url) {
  return exec(process.execPath, ['scripts/db.mjs', command, ...flags], {
    env: { ...process.env, DATABASE_URL: url },
    timeout: 15000,
  });
}
const flags = (command: string) => [
  ...(command === 'down' ? ['--steps', '3'] : []),
  '--disposable',
  '--expected-database',
  f.db,
  '--owner-run',
  RUN_ID,
];
const tables = async () =>
  (
    await f.c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
  ).rows.map((r) => r.tablename);
const catalog = [
  'bays',
  'customers',
  'dealerships',
  'service_types',
  'technician_skills',
  'technicians',
  'vehicles',
];
const all = [
  ...catalog,
  'appointment_revisions',
  'appointments',
  'idempotency_keys',
  'outbox_events',
  'schema_migrations',
].sort();
const ledger = async () => (await f.c.query('SELECT * FROM schema_migrations ORDER BY id')).rows;
const snapshot = async (names: string[]) =>
  Promise.all(
    names.map(async (n) =>
      (
        await f.c.query(
          `SELECT to_jsonb(t) AS row FROM public.${pg.escapeIdentifier(n)} t ORDER BY to_jsonb(t)`,
        )
      ).rows.map((r) => r.row),
    ),
  );
const marker = async () =>
  (
    await f.c.query(
      "SELECT shobj_description(oid,'pg_database') comment FROM pg_database WHERE datname=current_database()",
    )
  ).rows[0]?.comment;
async function copyMigrations() {
  const dir = await mkdtemp(join(tmpdir(), 'keyloop-t2-migration-'));
  scratch.push(dir);
  await cp('migrations', dir, { recursive: true });
  return dir;
}
async function pair(dir: string, name: string, up: string, down: string) {
  await writeFile(join(dir, name + '.up.sql'), up);
  await writeFile(join(dir, name + '.down.sql'), down);
}
it('MIGRATION-CYCLE', async () => {
  await cli('up');
  expect(await tables()).toEqual(all);
  const definitions = async () =>
    (
      await f.c.query(
        "SELECT conname,pg_get_constraintdef(oid) body FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY conname",
      )
    ).rows;
  const original = await definitions();
  const hashes = await Promise.all(
    ['up', 'down'].map(async (part) =>
      createHash('sha256')
        .update(await readFile(`migrations/0001-scheduler.${part}.sql`))
        .digest('hex'),
    ),
  );
  expect(await ledger()).toMatchObject([
    { id: 1, name: '0001-scheduler', up_sha256: hashes[0], down_sha256: hashes[1] },
    {
      id: 2,
      name: '0002-idempotency',
      up_sha256: createHash('sha256')
        .update(await readFile('migrations/0002-idempotency.up.sql'))
        .digest('hex'),
      down_sha256: createHash('sha256')
        .update(await readFile('migrations/0002-idempotency.down.sql'))
        .digest('hex'),
    },
    {
      id: 3,
      name: '0003-appointment-revisions',
      up_sha256: createHash('sha256')
        .update(await readFile('migrations/0003-appointment-revisions.up.sql'))
        .digest('hex'),
      down_sha256: createHash('sha256')
        .update(await readFile('migrations/0003-appointment-revisions.down.sql'))
        .digest('hex'),
    },
  ]);
  await cli('seed', flags('seed'));
  await cli('seed', flags('seed'));
  await cli('down', flags('down'));
  expect(await tables()).toEqual(['schema_migrations']);
  expect(await ledger()).toEqual([]);
  expect(
    (await f.c.query("SELECT extname FROM pg_extension WHERE extname='btree_gist'")).rowCount,
  ).toBe(1);
  expect(await marker()).toBe('keyloop.test.owner=' + RUN_ID);
  await cli('up');
  expect(await tables()).toEqual(all);
  expect(await definitions()).toEqual(original);
});
it.each(['up', 'down'])('MIGRATION-CHECKSUM %s', async (direction) => {
  const dir = await copyMigrations();
  const invoke = () => run('up', { directory: dir });
  await invoke();
  const p = join(dir, '0001-scheduler.' + direction + '.sql'),
    file = await readFile(p),
    before = await ledger();
  await appendFile(p, ' ');
  await expect(invoke()).rejects.toThrow('MIGRATION_CHECKSUM_MISMATCH');
  expect(await ledger()).toEqual(before);
  await writeFile(p, file);
  await invoke();
  expect(await ledger()).toEqual(before);
});
it('MIGRATION-ROLLBACK up preserves prior committed steps', async () => {
  const directory = await copyMigrations();
  await pair(
    directory,
    '0004-fault',
    'CREATE TABLE public.probe (n integer CONSTRAINT probe_ck CHECK(n>0)); INSERT INTO public.probe VALUES(1); INSERT INTO public.probe VALUES(0);',
    'DROP TABLE public.probe;',
  );
  await expect(run('up', { directory })).rejects.toMatchObject({
    code: '23514',
    constraint: 'probe_ck',
  });
  expect(await tables()).toEqual(all);
  expect((await ledger()).map((r) => r.id)).toEqual([1, 2, 3]);
});
it('MIGRATION-ROLLBACK down preserves the failed step after reverting its successor', async () => {
  const directory = await copyMigrations();
  await pair(
    directory,
    '0004-index',
    'CREATE INDEX second_idx ON public.dealerships(name);',
    'DROP INDEX public.second_idx; CREATE TEMP TABLE fault(n integer CONSTRAINT probe_ck CHECK(n>0)); INSERT INTO fault VALUES(0);',
  );
  await pair(
    directory,
    '0005-index',
    'CREATE INDEX third_idx ON public.vehicles(reference);',
    'DROP INDEX public.third_idx;',
  );
  await run('up', { directory });
  await run('seed', { directory });
  const before = await snapshot(catalog);
  await expect(run('down', { directory, steps: 2 })).rejects.toMatchObject({
    code: '23514',
    constraint: 'probe_ck',
  });
  expect((await ledger()).map((r) => r.id)).toEqual([1, 2, 3, 4]);
  expect(await snapshot(catalog)).toEqual(before);
  expect(
    (
      await f.c.query(
        "SELECT to_regclass('second_idx') AS second,to_regclass('third_idx') AS third",
      )
    ).rows,
  ).toEqual([{ second: 'second_idx', third: null }]);
});
it('MIGRATION-CHECKSUM rejects missing or out-of-order files and noncontiguous ledger', async () => {
  const directory = await copyMigrations();
  await run('up', { directory });
  await pair(directory, '0005-gap', 'SELECT 1;', 'SELECT 1;');
  await expect(run('up', { directory })).rejects.toThrow('MIGRATION_ORDER');
  await pair(directory, '0004-index', 'SELECT 1;', 'SELECT 1;');
  await run('up', { directory });
  await f.c.query('DELETE FROM schema_migrations WHERE id=4');
  await expect(run('up', { directory })).rejects.toThrow('MIGRATION_ORDER');
});
it('SCHEMA-RUNNER-INDEPENDENT', async () => {
  const app = createApplicationPool(f.url),
    ready = createReadinessPool(f.url);
  const held = await Promise.all([
    ...Array.from({ length: 10 }, () => app.connect()),
    ready.connect(),
  ]);
  try {
    await cli('up');
    expect(await tables()).toEqual(all);
  } finally {
    for (const c of held) c.release();
    await Promise.all([app.end(), ready.end()]);
  }
});
async function waitingRunner(blocker: number) {
  const until = Date.now() + 3500;
  do {
    const { rows } = await f.c.query(
      "SELECT pid,wait_event,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))",
      [blocker],
    );
    if (rows.length) {
      console.log('runner wait', rows);
      return Number(rows[0].pid);
    }
    await new Promise((r) => setTimeout(r, 15));
  } while (Date.now() < until);
  throw new Error('expected real runner lock wait');
}
async function heldLocks(pid: number, mode: string) {
  return (
    await f.c.query(
      "SELECT relname FROM pg_locks JOIN pg_class ON relation=pg_class.oid WHERE pid=$1 AND mode=$2 AND granted AND relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname",
      [pid, mode],
    )
  ).rows.map((r) => r.relname);
}
it('MIGRATION-LOCK second runner waits on the first and rereads the ledger', async () => {
  await run('up');
  const directory = await copyMigrations();
  await pair(
    directory,
    '0004-index',
    'CREATE INDEX once_only_idx ON public.bays(label);',
    'DROP INDEX public.once_only_idx;',
  );
  const blocker = await f.connect('barrier');
  await blocker.query('BEGIN');
  await blocker.query('LOCK TABLE public.bays IN ACCESS EXCLUSIVE MODE');
  const pid = (await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  const first = run('up', { directory }).then(
    () => null,
    (e) => e,
  );
  let second: Promise<unknown> | undefined;
  try {
    const p1 = await waitingRunner(pid);
    second = run('up', { directory }).then(
      () => null,
      (e) => e,
    );
    const p2 = await waitingRunner(p1);
    expect(
      (await f.c.query('SELECT wait_event FROM pg_stat_activity WHERE pid=$1', [p2])).rows[0]
        ?.wait_event,
    ).toBe('advisory');
  } finally {
    await blocker.query('ROLLBACK');
    expect(await first).toBeNull();
    if (second) expect(await second).toBeNull();
  }
  expect(await ledger()).toHaveLength(4);
  expect(
    (
      await f.c.query(
        "SELECT pid FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
      )
    ).rows,
  ).toEqual([]);
});
for (const cmd of ['down', 'seed']) {
  for (const [title, reason, comment] of [
    ['DATABASE', 'DB_NAME_MISMATCH', undefined],
    ['MARKER-MISSING', 'DB_OWNER_MARKER_MISSING', null],
    ['MARKER-MISMATCH', 'DB_OWNER_MARKER_MISMATCH', 'keyloop.test.owner=unrelated'],
    ['MARKER-MISMATCH', 'DB_OWNER_MARKER_MISMATCH', 'malformed'],
  ] as const) {
    it(`MIGRATION-OWNERSHIP-${title} ${cmd} ${comment ?? ''}`, async () => {
      await run('up');
      const before = await snapshot(all);
      if (comment !== undefined)
        await f.c.query(
          'COMMENT ON DATABASE ' +
            pg.escapeIdentifier(f.db) +
            ' IS ' +
            (comment === null ? 'NULL' : pg.escapeLiteral(comment)),
        );
      const original = await marker();
      const args = flags(cmd).map((v) => (title === 'DATABASE' && v === f.db ? 'another_name' : v));
      await expect(cli(cmd, args)).rejects.toMatchObject({
        stderr: expect.stringContaining(reason),
      });
      expect(await snapshot(all)).toEqual(before);
      expect(await marker()).toBe(original);
    });
  }
  it(`MIGRATION-OWNERSHIP-LOOPBACK ${cmd}`, async () => {
    // Unix sockets and overrides are local. The nonloopback documentation address is tested
    // with every socket connection trapped by a preload before it reaches the network.
    const dir = await mkdtemp(join(tmpdir(), 'keyloop-t2-endpoint-'));
    scratch.push(dir);
    const preload = join(dir, 'no-connect.cjs');
    await writeFile(
      preload,
      "require('node:net').Socket.prototype.connect=function(){throw new Error('NETWORK_ATTEMPT')};",
    );
    for (const url of [
      'postgres://192.0.2.1/test',
      'postgres:///test',
      'postgres://127.0.0.1/test?host=remote.invalid',
      'postgres://%2Ftmp/test',
    ]) {
      await expect(
        exec(process.execPath, ['--require', preload, 'scripts/db.mjs', cmd, ...flags(cmd)], {
          env: { ...process.env, DATABASE_URL: url },
        }),
      ).rejects.toMatchObject({ stderr: expect.stringContaining('DB_TARGET_NOT_LOOPBACK') });
    }
  });
  it(`MIGRATION-DOWN-SAFETY requires flags and refuses production for ${cmd}`, async () => {
    await run('up');
    await expect(cli(cmd)).rejects.toMatchObject({
      stderr: expect.stringContaining('DB_DISPOSABLE_FLAGS_REQUIRED'),
    });
    await expect(
      exec(process.execPath, ['scripts/db.mjs', cmd, ...flags(cmd)], {
        env: { ...process.env, DATABASE_URL: f.url, NODE_ENV: 'production' },
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining('DB_PRODUCTION_REFUSED') });
    expect(await ledger()).toHaveLength(3);
  });
}
async function demoAppointment() {
  const {
    rows: [r],
  } = await f.c.query(
    'SELECT v.dealership_id,v.id vehicle_id,v.customer_id,s.id service_type_id,k.technician_id,b.id bay_id FROM vehicles v JOIN service_types s USING(dealership_id) JOIN technician_skills k ON k.dealership_id=s.dealership_id AND k.service_type_id=s.id JOIN bays b ON b.dealership_id=v.dealership_id WHERE s.minutes=60 ORDER BY v.id,k.technician_id,b.id LIMIT 1',
  );
  expect(r).toBeDefined();
  return { ...canonical(), ...r };
}
it('SEED-IDEMPOTENT', async () => {
  await run('up');
  await run('seed');
  const before = await snapshot(catalog);
  expect(before.map((rows) => rows.length)).toEqual([2, 2, 1, 3, 4, 2, 2]);
  await run('seed');
  expect(await snapshot(catalog)).toEqual(before);
  const a = await demoAppointment();
  await insert(f.c, 'appointments', a);
  await insert(f.c, 'outbox_events', { ...envelope(a.id), dealership_id: a.dealership_id });
  const both = await snapshot(all);
  await run('seed');
  expect(await snapshot(all)).toEqual(both);
});
it.each(['partial', 'extra', 'duration', 'owner', 'zone'])('SEED-REFUSAL %s', async (fault) => {
  await run('up');
  await run('seed');
  const a = await demoAppointment();
  if (fault === 'partial') await f.c.query('DELETE FROM technician_skills');
  if (fault === 'extra')
    await insert(f.c, 'customers', {
      id: randomUUID(),
      dealership_id: a.dealership_id,
      reference: 'Extra',
    });
  if (fault === 'duration') await f.c.query('UPDATE service_types SET minutes=45 WHERE minutes=60');
  if (fault === 'owner') await f.c.query('UPDATE vehicles SET customer_id=$1', [a.customer_id]);
  if (fault === 'zone') await f.c.query("UPDATE dealerships SET timezone='UTC'");
  const before = await snapshot(all);
  for (const cmd of ['seed', 'down']) await expect(run(cmd)).rejects.toThrow('DB_CATALOG_MISMATCH');
  expect(await snapshot(all)).toEqual(before);
});
it('SEED-ROLLBACK after parent insert', async () => {
  await run('up');
  await f.c.query("ALTER TABLE public.technicians ADD CONSTRAINT injected_ck CHECK (label='')");
  await expect(run('seed')).rejects.toMatchObject({ code: '23514', constraint: 'injected_ck' });
  expect((await snapshot(catalog)).flat()).toEqual([]);
  await f.c.query('ALTER TABLE public.technicians DROP CONSTRAINT injected_ck');
  await run('seed');
  expect((await snapshot(catalog)).map((rows) => rows.length)).toEqual([2, 2, 1, 3, 4, 2, 2]);
});
it('APPOINTMENT-OUTBOX-ROLLBACK', async () => {
  await run('up');
  await run('seed');
  const a = await demoAppointment(),
    other = randomUUID();
  await f.c.query(
    'INSERT INTO dealerships SELECT $1,name,timezone,weekly_opening_hours FROM dealerships LIMIT 1',
    [other],
  );
  const observer = await f.connect('observer');
  await f.c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  await insert(f.c, 'appointments', a);
  await rejected(
    insert(f.c, 'outbox_events', { ...envelope(a.id), dealership_id: other }),
    '23503',
    'outbox_appointment_fk',
  );
  await f.c.query('ROLLBACK');
  const counts = async () =>
    (
      await observer.query(
        'SELECT (SELECT count(*)::int FROM appointments) a,(SELECT count(*)::int FROM outbox_events) e',
      )
    ).rows;
  expect(await counts()).toEqual([{ a: 0, e: 0 }]);
  await f.c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  await insert(f.c, 'appointments', a);
  await insert(f.c, 'outbox_events', { ...envelope(a.id), dealership_id: a.dealership_id });
  await f.c.query('COMMIT');
  expect(await counts()).toEqual([{ a: 1, e: 1 }]);
});
it('MIGRATION-DOWN-SAFETY concurrent writer commits a cancelled booking before down inspects', async () => {
  await run('up');
  await run('seed');
  const row = await demoAppointment(),
    writer = await f.connect('writer');
  await writer.query('BEGIN');
  await insert(writer, 'appointments', {
    ...row,
    status: 'cancelled',
    cancelled_at: row.created_at,
  });
  const pid = (await writer.query('SELECT pg_backend_pid() pid')).rows[0].pid,
    pending = run('down').then(
      () => null,
      (e) => e,
    );
  try {
    await waitingRunner(pid);
  } finally {
    await writer.query('COMMIT');
  }
  expect(await pending).toMatchObject({ message: expect.stringContaining('DB_BUSINESS_ROWS') });
  expect(await ledger()).toHaveLength(3);
  expect((await f.c.query('SELECT id FROM appointments')).rows).toEqual([{ id: row.id }]);
});
it.each(['seed', 'down'])(
  'MIGRATION-LOCK %s locks lexical prefix and times out cleanly',
  async (cmd) => {
    await run('up');
    await run('seed');
    const before = await snapshot(all);
    const writer = await f.connect('barrier');
    await writer.query('BEGIN');
    await writer.query('LOCK TABLE public.vehicles IN ROW EXCLUSIVE MODE');
    const pid = (await writer.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    const pending = run(cmd).then(
      () => null,
      (e) => e,
    );
    try {
      const runner = await waitingRunner(pid);
      expect(
        await heldLocks(runner, cmd === 'down' ? 'AccessExclusiveLock' : 'ShareRowExclusiveLock'),
      ).toEqual(
        (cmd === 'down' ? all.filter((t) => t !== 'schema_migrations') : catalog).filter(
          (t) => t !== 'vehicles',
        ),
      );
      if (cmd === 'seed') {
        const contender = await f.connect('catalog-writer');
        const other = (await contender.query('SELECT pg_backend_pid() pid')).rows[0].pid;
        let settled = false;
        const write = contender.query('UPDATE bays SET label=label').finally(() => {
          settled = true;
        });
        await observeBlock(f.c, other, runner, () => settled);
        const a = await demoAppointment();
        await f.c.query('BEGIN');
        try {
          await insert(f.c, 'appointments', a);
        } finally {
          await f.c.query('ROLLBACK');
        }
        expect(await pending).toMatchObject({ code: '55P03' });
        await write;
      } else expect(await pending).toMatchObject({ code: '55P03' });
    } finally {
      await writer.query('ROLLBACK');
    }
    expect(await snapshot(all)).toEqual(before);
  },
);
it('MIGRATION-DOWN-SAFETY refuses unknown tables and earlier dirty domain tables', async () => {
  await f.c.query('CREATE TABLE public.bays(unrelated integer)');
  await expect(run('up')).rejects.toThrow('DB_UNEXPECTED_TABLES');
  expect(await tables()).toEqual(['bays']);
  await f.c.query('DROP TABLE public.bays');
  await run('up');
  await f.c.query('CREATE TABLE public.unrelated(n integer)');
  const before = await tables();
  for (const cmd of ['seed', 'down', 'up'])
    await expect(run(cmd)).rejects.toThrow('DB_UNEXPECTED_TABLES');
  expect(await tables()).toEqual(before);
  expect(await ledger()).toHaveLength(3);
});
it('SEED-IDEMPOTENT holds catalog writers out of the comparison and preserves the exact demo', async () => {
  await run('up');
  await run('seed');
  const before = await snapshot(catalog),
    blocker = await f.connect('barrier');
  await blocker.query('BEGIN');
  await blocker.query('LOCK TABLE public.vehicles IN ROW EXCLUSIVE MODE');
  const pid = (await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  const pending = run('seed').then(
    () => null,
    (e) => e,
  );
  try {
    await waitingRunner(pid);
  } finally {
    await blocker.query('ROLLBACK');
  }
  expect(await pending).toBeNull();
  expect(await snapshot(catalog)).toEqual(before);
});
it('MIGRATION-ROLLBACK restores successful DDL when the ledger write fails', async () => {
  const directory = await copyMigrations();
  await run('up', { directory });
  await f.c.query('ALTER TABLE schema_migrations ADD CONSTRAINT injected_id_ck CHECK(id<=3)');
  await pair(
    directory,
    '0004-probe',
    'CREATE TABLE public.probe(n integer); INSERT INTO public.probe VALUES(1);',
    'DROP TABLE public.probe;',
  );
  await expect(run('up', { directory })).rejects.toMatchObject({
    code: '23514',
    constraint: 'injected_id_ck',
  });
  expect(await tables()).toEqual(all);
  expect((await ledger()).map((r) => r.id)).toEqual([1, 2, 3]);
});
it('MIGRATION-DOWN-SAFETY reports every populated business relation and preserves both rows', async () => {
  await run('up');
  await run('seed');
  const a = await demoAppointment();
  await insert(f.c, 'appointments', a);
  await insert(f.c, 'outbox_events', { ...envelope(a.id), dealership_id: a.dealership_id });
  const before = await snapshot(all);
  await expect(run('down')).rejects.toThrow(
    'DB_BUSINESS_ROWS: appointments,outbox_events,appointment_revisions',
  );
  expect(await snapshot(all)).toEqual(before);
});
it.each(['seed', 'down'])(
  'MIGRATION-OWNERSHIP-MARKER-MISMATCH rechecks after advisory wait for %s',
  async (cmd) => {
    await run('up');
    const before = await snapshot(all);
    const guard = await f.connect('barrier');
    await guard.query('SELECT pg_advisory_lock(1263292240,2)');
    const pid = (await guard.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    const pending = run(cmd).then(
      () => null,
      (e) => e,
    );
    try {
      await waitingRunner(pid);
      await f.c.query(
        'COMMENT ON DATABASE ' + pg.escapeIdentifier(f.db) + " IS 'keyloop.test.owner=another-run'",
      );
    } finally {
      await guard.query('SELECT pg_advisory_unlock(1263292240,2)');
    }
    expect(await pending).toMatchObject({
      message: expect.stringContaining('DB_OWNER_MARKER_MISMATCH'),
    });
    expect(await snapshot(all)).toEqual(before);
  },
);
it.each(['missing applied pair', 'incomplete pair', 'duplicate ordinal'])(
  'MIGRATION-CHECKSUM rejects %s before SQL',
  async (fault) => {
    const directory = await copyMigrations();
    await run('up', { directory });
    const before = await snapshot(all);
    if (fault === 'duplicate ordinal')
      await pair(directory, '0001-duplicate', 'SELECT 1;', 'SELECT 1;');
    else {
      await rm(join(directory, '0001-scheduler.down.sql'));
      if (fault === 'missing applied pair') await rm(join(directory, '0001-scheduler.up.sql'));
    }
    await expect(run('up', { directory })).rejects.toThrow('MIGRATION_ORDER');
    expect(await snapshot(all)).toEqual(before);
  },
);
it.each(['idempotency_keys', 'appointment_revisions'])(
  'MIGRATION-DOWN-SAFETY protects registered later business relation %s',
  async (table) => {
    const directory = await copyMigrations();
    // Synthetic sentinel tables model an applied later migration. No future domain schema is shipped.
    await pair(
      directory,
      '0002-idempotency',
      'CREATE TABLE public.idempotency_keys (n integer);',
      'DROP TABLE public.idempotency_keys;',
    );
    await pair(
      directory,
      '0003-appointment-revisions',
      'CREATE TABLE public.appointment_revisions (n integer);',
      'DROP TABLE public.appointment_revisions;',
    );
    await run('up', { directory });
    await f.c.query('INSERT INTO public.' + pg.escapeIdentifier(table) + ' VALUES (1)');
    const names = await tables(),
      before = await snapshot(names);
    await expect(run('down', { directory, steps: 3 })).rejects.toThrow(
      'DB_BUSINESS_ROWS: ' + table,
    );
    expect(await snapshot(names)).toEqual(before);
    await f.c.query('DELETE FROM public.' + pg.escapeIdentifier(table));
    await run('down', { directory, steps: 3 });
    expect(await tables()).toEqual(['schema_migrations']);
    expect(await ledger()).toEqual([]);
  },
);
for (const cmd of ['seed', 'down']) {
  const ordered = cmd === 'seed' ? catalog : all.filter((t) => t !== 'schema_migrations');
  it.each(ordered)('MIGRATION-LOCK lexical prefix ' + cmd + ' stops at %s', async (table) => {
    await run('up');
    await run('seed');
    const holder = await f.connect('prefix-barrier');
    await holder.query('BEGIN');
    await holder.query(
      'LOCK TABLE public.' + pg.escapeIdentifier(table) + ' IN ROW EXCLUSIVE MODE',
    );
    const pid = (await holder.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    const pending = run(cmd).then(
      () => null,
      (e) => e,
    );
    try {
      const runner = await waitingRunner(pid);
      const actual = await heldLocks(
        runner,
        cmd === 'seed' ? 'ShareRowExclusiveLock' : 'AccessExclusiveLock',
      );
      console.log('granted lexical prefix', table, actual);
      expect(actual).toEqual(ordered.slice(0, ordered.indexOf(table)));
    } finally {
      await holder.query('ROLLBACK');
      expect(await pending).toBeNull();
    }
  });
}
