import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { beforeAll, beforeEach, afterAll, afterEach, expect } from 'vitest';
import {
  RUN_ID,
  startDatabaseWithProxy,
  type StartedDatabase,
  OWNER_LABEL,
  removeOwnedContainer,
} from './pg-fixture.js';

export const stamp = (hm: string) => `2026-12-01T${hm}:00Z`;
export const ids = {
  D1: 'd1000000-0000-0000-0000-000000000001',
  D2: 'd2000000-0000-0000-0000-000000000002',
  C11: 'c1100000-0000-0000-0000-000000000011',
  C12: 'c1200000-0000-0000-0000-000000000012',
  C21: 'c2100000-0000-0000-0000-000000000021',
  V11: 'e1100000-0000-0000-0000-000000000011',
  V12: 'e1200000-0000-0000-0000-000000000012',
  V21: 'e2100000-0000-0000-0000-000000000021',
  B11: 'b1100000-0000-0000-0000-000000000011',
  B12: 'b1200000-0000-0000-0000-000000000012',
  B13: 'b1300000-0000-0000-0000-000000000013',
  B21: 'b2100000-0000-0000-0000-000000000021',
  T11: 'a1100000-0000-0000-0000-000000000011',
  T12: 'a1200000-0000-0000-0000-000000000012',
  T13: 'a1300000-0000-0000-0000-000000000013',
  T21: 'a2100000-0000-0000-0000-000000000021',
  S60: '51600000-0000-0000-0000-000000000060',
  S30: '51300000-0000-0000-0000-000000000030',
  S120: '51200000-0000-0000-0000-000000000120',
  S90: '51900000-0000-0000-0000-000000000090',
  S260: '52600000-0000-0000-0000-000000000260',
};
const catalog = `-- fixed UUID aliases
INSERT INTO dealerships VALUES
 ('d1000000-0000-0000-0000-000000000001','D1','Europe/London','{"mon":[[540,1020]],"tue":[[540,1020]],"wed":[[540,1020]],"thu":[[540,1020]],"fri":[[540,1020]],"sat":[],"sun":[]}'),
 ('d2000000-0000-0000-0000-000000000002','D2','Europe/London','{"mon":[],"tue":[],"wed":[],"thu":[],"fri":[],"sat":[],"sun":[]}');
INSERT INTO customers VALUES
 ('c1100000-0000-0000-0000-000000000011','d1000000-0000-0000-0000-000000000001','C11'),
 ('c1200000-0000-0000-0000-000000000012','d1000000-0000-0000-0000-000000000001','C12'),
 ('c2100000-0000-0000-0000-000000000021','d2000000-0000-0000-0000-000000000002','C21');
INSERT INTO vehicles VALUES
 ('e1100000-0000-0000-0000-000000000011','d1000000-0000-0000-0000-000000000001','c1100000-0000-0000-0000-000000000011','V11'),
 ('e1200000-0000-0000-0000-000000000012','d1000000-0000-0000-0000-000000000001','c1200000-0000-0000-0000-000000000012','V12'),
 ('e2100000-0000-0000-0000-000000000021','d2000000-0000-0000-0000-000000000002','c2100000-0000-0000-0000-000000000021','V21');
INSERT INTO bays VALUES
 ('b1100000-0000-0000-0000-000000000011','d1000000-0000-0000-0000-000000000001','B11'),
 ('b1200000-0000-0000-0000-000000000012','d1000000-0000-0000-0000-000000000001','B12'),
 ('b1300000-0000-0000-0000-000000000013','d1000000-0000-0000-0000-000000000001','B13'),
 ('b2100000-0000-0000-0000-000000000021','d2000000-0000-0000-0000-000000000002','B21');
INSERT INTO technicians VALUES
 ('a1100000-0000-0000-0000-000000000011','d1000000-0000-0000-0000-000000000001','T11'),
 ('a1200000-0000-0000-0000-000000000012','d1000000-0000-0000-0000-000000000001','T12'),
 ('a1300000-0000-0000-0000-000000000013','d1000000-0000-0000-0000-000000000001','T13'),
 ('a2100000-0000-0000-0000-000000000021','d2000000-0000-0000-0000-000000000002','T21');
INSERT INTO service_types VALUES
 ('51600000-0000-0000-0000-000000000060','d1000000-0000-0000-0000-000000000001','S60',60),
 ('51300000-0000-0000-0000-000000000030','d1000000-0000-0000-0000-000000000001','S30',30),
 ('51200000-0000-0000-0000-000000000120','d1000000-0000-0000-0000-000000000001','S120',120),
 ('51900000-0000-0000-0000-000000000090','d1000000-0000-0000-0000-000000000001','S90',90),
 ('52600000-0000-0000-0000-000000000260','d2000000-0000-0000-0000-000000000002','S260',60);
INSERT INTO technician_skills
 SELECT 'd1000000-0000-0000-0000-000000000001', t.id, s.id FROM technicians t, service_types s
  WHERE t.label IN ('T11','T12') AND t.dealership_id='d1000000-0000-0000-0000-000000000001' AND s.dealership_id='d1000000-0000-0000-0000-000000000001';
INSERT INTO technician_skills VALUES
 ('d1000000-0000-0000-0000-000000000001','a1300000-0000-0000-0000-000000000013','51300000-0000-0000-0000-000000000030'),
 ('d2000000-0000-0000-0000-000000000002','a2100000-0000-0000-0000-000000000021','52600000-0000-0000-0000-000000000260');
`;
export const canonical = () => ({
  id: randomUUID(),
  dealership_id: ids.D1,
  customer_id: ids.C11,
  vehicle_id: ids.V11,
  service_type_id: ids.S60,
  technician_id: ids.T11,
  bay_id: ids.B11,
  duration_minutes: 60,
  start_at: stamp('09:00'),
  end_at: stamp('10:00'),
  status: 'confirmed',
  version: 1,
  created_at: stamp('08:00'),
  cancelled_at: null,
});
export type Row = Record<string, unknown>;
export function insert(c: pg.Client, table: string, row: Row) {
  const keys = Object.keys(row);
  return c
    .query(
      `INSERT INTO public.${pg.escapeIdentifier(table)} (${keys.map(pg.escapeIdentifier).join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
      Object.values(row),
    )
    .catch((error: pg.DatabaseError) => {
      if (error.column) console.log('rejected column', error.code, error.table, error.column);
      throw error;
    });
}
export const book = (c: pg.Client, patch: Row = {}) =>
  insert(c, 'appointments', { ...canonical(), ...patch });
export const envelope = (appointment_id: string) => ({
  id: randomUUID(),
  dealership_id: ids.D1,
  appointment_id,
  appointment_version: 1,
  event_type: 'AppointmentConfirmed',
  schema_version: 1,
  occurred_at: stamp('08:00'),
  payload: { appointmentId: appointment_id },
  request_id: randomUUID(),
  traceparent: null,
});
export async function rejected(p: Promise<unknown>, code: string, ...names: string[]) {
  const result = await p.then(
    () => null,
    (e: pg.DatabaseError) => e,
  );
  expect(result, 'SQL unexpectedly accepted the write').toBeTruthy();
  expect(result?.code).toBe(code);
  if (names.length) expect(names).toContain(result?.constraint);
  console.log('SQL rejection', result?.code, result?.constraint ?? result?.column ?? '');
}
export function suite(schema = true) {
  let fixture: StartedDatabase, admin: pg.Client, client: pg.Client, db: string, url: string;
  let createdDatabase = false;
  const sessions: pg.Client[] = [];
  async function connect(label: string) {
    const c = new pg.Client({
      connectionString: url,
      application_name: `${db}-${label}`,
      statement_timeout: 10000,
      connectionTimeoutMillis: 5000,
    });
    await c.connect();
    sessions.push(c);
    return c;
  }
  beforeAll(async () => {
    fixture = await startDatabaseWithProxy();
    admin = await fixture.db.connectDirect();
    console.log('owned fixture', fixture.db.id, OWNER_LABEL, RUN_ID, fixture.ready.result);
  });
  beforeEach(async () => {
    createdDatabase = false;
    db = 't2_' + randomUUID().replaceAll('-', '');
    const target = new URL(fixture.appUrl);
    target.pathname = '/' + db;
    url = target.href;
    await admin.query('CREATE DATABASE ' + pg.escapeIdentifier(db));
    createdDatabase = true;
    await admin.query(
      'COMMENT ON DATABASE ' +
        pg.escapeIdentifier(db) +
        ' IS ' +
        pg.escapeLiteral('keyloop.test.owner=' + RUN_ID),
    );
    client = await connect('primary');
    if (schema) {
      await client.query(
        await readFile(new URL('../../migrations/0001-scheduler.up.sql', import.meta.url), 'utf8'),
      );
      const mutation = process.env.KEYLOOP_T2_OMIT;
      if (mutation) {
        const ddl = omission.get(mutation);
        if (!ddl) throw new Error('unknown T2 omission control');
        console.log('isolated negative control', mutation, ddl);
        await client.query(ddl);
      }
      await client.query(catalog);
      const positive = canonical();
      await insert(client, 'appointments', positive);
      await client.query('DELETE FROM public.appointments WHERE id=$1', [positive.id]);
    }
  });
  afterEach(async () => {
    await Promise.all(sessions.splice(0).map((c) => c.end()));
    if (createdDatabase) await admin.query('DROP DATABASE ' + pg.escapeIdentifier(db));
  });
  afterAll(async () => {
    try {
      await admin?.end();
    } finally {
      try {
        await fixture?.proxy.close();
      } finally {
        if (fixture)
          expect(removeOwnedContainer(fixture.db.id, OWNER_LABEL, RUN_ID)).toBe('removed');
      }
    }
  });
  return {
    get c() {
      return client;
    },
    get db() {
      return db;
    },
    get url() {
      return url;
    },
    connect,
  };
}

export const conflicts = [
  {
    resource: 'bay',
    title: 'BAY-OVERLAP',
    patch: { technician_id: ids.T12, vehicle_id: ids.V12, customer_id: ids.C12 },
  },
  {
    resource: 'technician',
    title: 'TECH-OVERLAP',
    patch: { bay_id: ids.B12, vehicle_id: ids.V12, customer_id: ids.C12 },
  },
  {
    resource: 'vehicle',
    title: 'VEHICLE-OVERLAP',
    patch: { bay_id: ids.B12, technician_id: ids.T12 },
  },
] as const;
export async function overlap(c: pg.Client, resource: string, patch: Row, scenario: string) {
  const a = randomUUID(),
    b = randomUUID(),
    name = 'appt_' + resource + '_no_overlap';
  const candidate = (extra: Row) => book(c, { ...patch, id: b, ...extra });
  await book(c, { id: a });
  if (scenario === 'cancel first') {
    await c.query("UPDATE appointments SET status='cancelled',cancelled_at=now() WHERE id=$1", [a]);
    expect((await candidate({})).rowCount).toBe(1);
    return;
  }
  if (scenario === 'cancel candidate' || scenario === 'restore cancelled') {
    expect((await candidate({ status: 'cancelled', cancelled_at: stamp('08:00') })).rowCount).toBe(
      1,
    );
    if (scenario === 'restore cancelled')
      await rejected(
        c.query("UPDATE appointments SET status='confirmed', cancelled_at=NULL WHERE id=$1", [b]),
        '23P01',
        name,
      );
    return;
  }
  if (scenario === 'adjacent' || scenario === 'move') {
    await candidate({ start_at: stamp('08:00'), end_at: stamp('09:00') });
    if (scenario === 'move') {
      await rejected(
        c.query('UPDATE appointments SET start_at=$1,end_at=$2 WHERE id=$3', [
          stamp('09:30'),
          stamp('10:30'),
          b,
        ]),
        '23P01',
        name,
      );
      expect(
        (await c.query('SELECT start_at FROM appointments WHERE id=$1', [b])).rows[0]?.start_at,
      ).toEqual(new Date(stamp('08:00')));
    } else await book(c, { ...patch, start_at: stamp('10:00'), end_at: stamp('11:00') });
    return;
  }
  if (scenario === 'immediate') {
    await c.query('BEGIN');
    try {
      await c.query('SET CONSTRAINTS ALL DEFERRED');
      await rejected(candidate({}), '23P01', name);
    } finally {
      await c.query('ROLLBACK');
    }
    expect(
      (await c.query('SELECT condeferrable FROM pg_constraint WHERE conname=$1', [name])).rows,
    ).toEqual([{ condeferrable: false }]);
    return;
  }
  const ranges = new Map<string, Row>([
    ['equal', {}],
    ['partial', { start_at: stamp('09:30'), end_at: stamp('10:30') }],
    [
      'contained',
      {
        service_type_id: ids.S30,
        duration_minutes: 30,
        start_at: stamp('09:15'),
        end_at: stamp('09:45'),
      },
    ],
    [
      'containing',
      {
        service_type_id: ids.S120,
        duration_minutes: 120,
        start_at: stamp('08:30'),
        end_at: stamp('10:30'),
      },
    ],
  ]);
  await rejected(candidate(ranges.get(scenario) ?? {}), '23P01', name);
  expect((await c.query('SELECT id FROM appointments')).rows).toEqual([{ id: a }]);
}
export const scenarios = [
  'equal',
  'partial',
  'contained',
  'containing',
  'adjacent',
  'cancel candidate',
  'cancel first',
  'move',
  'restore cancelled',
  'immediate',
];
export async function observeBlock(
  c: pg.Client,
  waiting: number,
  blocking: number,
  settled: () => boolean,
) {
  const deadline = Date.now() + 3500;
  do {
    const {
      rows: [row],
    } = await c.query(
      'SELECT pid,state,wait_event_type,wait_event,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',
      [waiting],
    );
    if (
      row?.state === 'active' &&
      row.wait_event_type === 'Lock' &&
      row.blockers.includes(blocking)
    ) {
      expect(settled()).toBe(false);
      console.log('observed wait', JSON.stringify(row));
      return;
    }
    if (settled()) break;
    await new Promise((r) => setTimeout(r, 15));
  } while (Date.now() < deadline);
  throw new Error('No active Lock wait with the expected blocking PID observed');
}

// Negative controls operate only on the fresh owned database constructed by suite().
const omission = new Map([
  ['bay', 'ALTER TABLE public.appointments DROP CONSTRAINT appt_bay_no_overlap'],
  ['technician', 'ALTER TABLE public.appointments DROP CONSTRAINT appt_technician_no_overlap'],
  ['vehicle', 'ALTER TABLE public.appointments DROP CONSTRAINT appt_vehicle_no_overlap'],
  ['exact', 'ALTER TABLE public.appointments DROP CONSTRAINT appt_duration_exact_ck'],
  ['snapshot', 'ALTER TABLE public.appointments DROP CONSTRAINT appt_service_duration_fk'],
  [
    'upper',
    'ALTER TABLE public.service_types DROP CONSTRAINT service_types_minutes_ck, ADD CONSTRAINT service_types_minutes_ck CHECK(minutes >= 1)',
  ],
  [
    'lower',
    'ALTER TABLE public.service_types DROP CONSTRAINT service_types_minutes_ck, ADD CONSTRAINT service_types_minutes_ck CHECK(minutes <= 1440)',
  ],
]);
