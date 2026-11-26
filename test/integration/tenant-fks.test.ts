import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  book,
  canonical,
  envelope,
  ids as I,
  insert,
  rejected,
  suite,
  type Row,
} from '../helpers/schema-fixture.js';
const f = suite();
const vehicle = () => ({
  id: randomUUID(),
  dealership_id: I.D1,
  customer_id: I.C11,
  reference: 'Synthetic vehicle',
});
const skill = () => ({ dealership_id: I.D1, technician_id: I.T13, service_type_id: I.S60 });
const children = new Map<string, () => Row>([
  ['bays', () => ({ id: randomUUID(), dealership_id: I.D1, label: 'Synthetic bay' })],
  ['technicians', () => ({ id: randomUUID(), dealership_id: I.D1, label: 'Synthetic tech' })],
  ['customers', () => ({ id: randomUUID(), dealership_id: I.D1, reference: 'Synthetic customer' })],
  [
    'service_types',
    () => ({ id: randomUUID(), dealership_id: I.D1, name: 'Synthetic service', minutes: 60 }),
  ],
  ['vehicles', vehicle],
]);
it.each([...children])('DEALERSHIP-FK %s', async (table, make) => {
  const row = make();
  // A vehicle with a nonexistent tenant also breaks its owner tuple.
  const allowed = table === 'vehicles' ? ['vehicles_customer_fk'] : [];
  await rejected(
    insert(f.c, table, { ...row, dealership_id: randomUUID() }),
    '23503',
    table + '_dealership_fk',
    ...allowed,
  );
});
it.each([
  ['vehicles', vehicle, { customer_id: I.C21 }, ['vehicles_customer_fk']],
  ['technician_skills', skill, { technician_id: I.T21 }, ['skills_technician_fk']],
  ['technician_skills', skill, { service_type_id: I.S260 }, ['skills_service_fk']],
  ...(
    [
      [{ vehicle_id: I.V21 }, ['appt_vehicle_owner_fk']],
      [{ customer_id: I.C12 }, ['appt_vehicle_owner_fk']],
      [{ bay_id: I.B21 }, ['appt_bay_fk']],
      [{ technician_id: I.T13 }, ['appt_skill_fk']],
      [{ customer_id: I.C21 }, ['appt_customer_fk', 'appt_vehicle_owner_fk']],
      [{ technician_id: I.T21 }, ['appt_technician_fk', 'appt_skill_fk']],
      [{ service_type_id: I.S260 }, ['appt_service_duration_fk', 'appt_skill_fk']],
    ] as [Row, string[]][]
  ).map(([patch, names]) => ['appointments', canonical, patch, names]),
] as [string, () => Row, Row, string[]][])(
  'TENANT-FK %s %j %j %j',
  async (table, make, patch, names) => {
    await rejected(insert(f.c, table, { ...make(), ...patch }), '23503', ...names);
  },
);
it('TENANT-FK update and parent history', async () => {
  const {
    rows: [{ id }],
  } = await book(f.c);
  await rejected(
    f.c.query('UPDATE appointments SET technician_id=$1 WHERE id=$2', [I.T13, id]),
    '23503',
    'appt_skill_fk',
  );
  await rejected(
    f.c.query('DELETE FROM technician_skills WHERE technician_id=$1 AND service_type_id=$2', [
      I.T11,
      I.S60,
    ]),
    '23503',
    'appt_skill_fk',
  );
  await rejected(
    f.c.query('UPDATE vehicles SET customer_id=$1 WHERE id=$2', [I.C12, I.V11]),
    '23503',
    'appt_vehicle_owner_fk',
  );
  await rejected(
    insert(f.c, 'outbox_events', { ...envelope(id), dealership_id: I.D2 }),
    '23503',
    'outbox_appointment_fk',
  );
  await book(f.c, {
    dealership_id: I.D2,
    vehicle_id: I.V21,
    customer_id: I.C21,
    technician_id: I.T21,
    bay_id: I.B21,
    service_type_id: I.S260,
  });
  expect(
    (await f.c.query('SELECT id,technician_id FROM appointments WHERE id=$1', [id])).rows,
  ).toEqual([{ id, technician_id: I.T11 }]);
});
const fkSpec = `
bays_dealership_fk bays dealership_id dealerships id
technicians_dealership_fk technicians dealership_id dealerships id
service_types_dealership_fk service_types dealership_id dealerships id
customers_dealership_fk customers dealership_id dealerships id
vehicles_dealership_fk vehicles dealership_id dealerships id
vehicles_customer_fk vehicles dealership_id,customer_id customers dealership_id,id
skills_dealership_fk technician_skills dealership_id dealerships id
skills_technician_fk technician_skills dealership_id,technician_id technicians dealership_id,id
skills_service_fk technician_skills dealership_id,service_type_id service_types dealership_id,id
appt_dealership_fk appointments dealership_id dealerships id
appt_customer_fk appointments dealership_id,customer_id customers dealership_id,id
appt_vehicle_owner_fk appointments dealership_id,vehicle_id,customer_id vehicles dealership_id,id,customer_id
appt_technician_fk appointments dealership_id,technician_id technicians dealership_id,id
appt_bay_fk appointments dealership_id,bay_id bays dealership_id,id
appt_service_duration_fk appointments dealership_id,service_type_id,duration_minutes service_types dealership_id,id,minutes
appt_skill_fk appointments dealership_id,technician_id,service_type_id technician_skills dealership_id,technician_id,service_type_id
outbox_dealership_fk outbox_events dealership_id dealerships id
outbox_appointment_fk outbox_events dealership_id,appointment_id appointments dealership_id,id`;
it('TENANT-FK catalog matches all immediate RESTRICT tuple definitions', async () => {
  const attrs = (table: string, keys: string) =>
    `ARRAY(SELECT attname FROM unnest(${keys}) WITH ORDINALITY k(n,i) JOIN pg_attribute ON attrelid=${table} AND attnum=n ORDER BY i)`;
  const { rows } = await f.c
    .query(`SELECT conname,conrelid::regclass::text child,confrelid::regclass::text parent,
 array_to_string(${attrs('conrelid', 'conkey')},',') cols,array_to_string(${attrs('confrelid', 'confkey')},',') refs,confupdtype::text AS upd,confdeltype::text AS del,confmatchtype::text AS match,condeferrable FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace ORDER BY conname`);
  expect(rows).toEqual(
    fkSpec
      .trim()
      .split('\n')
      .sort()
      .map((line) => {
        const [conname, child, cols, parent, refs] = line.split(' ');
        return {
          conname,
          child,
          cols,
          parent,
          refs,
          upd: 'r',
          del: 'r',
          match: 's',
          condeferrable: false,
        };
      }),
  );
});
const sampleId = 'aaaaaaaa-0000-4000-8000-000000000001';
const hours = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
for (const [table, make] of new Map<string, () => Row>([
  ...children,
  [
    'dealerships',
    () => ({ id: randomUUID(), name: 'D', timezone: 'UTC', weekly_opening_hours: hours }),
  ],
  ['technician_skills', skill],
  ['appointments', canonical],
  ['outbox_events', () => envelope(sampleId)],
])) {
  it.each(Object.keys(make()).filter((key) => !['cancelled_at', 'traceparent'].includes(key)))(
    'REQUIRED-NULL ' + table + '.%s',
    async (column) => {
      if (table === 'outbox_events') await book(f.c, { id: sampleId });
      await expect(insert(f.c, table, { ...make(), [column]: null })).rejects.toMatchObject({
        code: '23502',
        table,
        column,
      });
    },
  );
}
it('OUTBOX-SCHEMA', async () => {
  const id = sampleId;
  await book(f.c, { id });
  const write = (patch: Row = {}) => insert(f.c, 'outbox_events', { ...envelope(id), ...patch });
  await write();
  await rejected(write(), '23505', 'outbox_event_key_uq');
  const invalid: [Row, string[]][] = [
    [{ payload: { appointmentId: id.toUpperCase() } }, ['outbox_payload_ck']],
    [{ payload: { appointmentId: randomUUID() } }, ['outbox_payload_ck']],
    [{ payload: { appointmentId: id, email: 'fixture' } }, ['outbox_payload_ck']],
    [{ appointment_version: 0 }, ['outbox_version_ck', 'outbox_type_version_ck']],
    [{ appointment_version: 2 }, ['outbox_type_version_ck']],
    [{ event_type: 'AppointmentRescheduled' }, ['outbox_type_version_ck']],
    [{ event_type: 'unknown' }, ['outbox_type_ck', 'outbox_type_version_ck']],
    [{ schema_version: 2 }, ['outbox_schema_ck']],
    [{ occurred_at: 'infinity' }, ['outbox_finite_ck']],
    ...[
      'invalid',
      '00-' + '0'.repeat(32) + '-' + '1'.repeat(16) + '-00',
      '00-' + '1'.repeat(32) + '-' + '0'.repeat(16) + '-01',
    ].map((traceparent): [Row, string[]] => [{ traceparent }, ['outbox_traceparent_ck']]),
  ];
  for (const [patch, names] of invalid) await rejected(write(patch), '23514', ...names);
  await write({
    appointment_version: 7,
    event_type: 'AppointmentCancelled',
    traceparent: '00-' + '1'.repeat(32) + '-' + '2'.repeat(16) + '-00',
  });
  expect((await f.c.query('SELECT count(*)::int n FROM outbox_events')).rows).toEqual([{ n: 2 }]);
});
