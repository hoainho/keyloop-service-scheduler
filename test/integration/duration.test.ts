import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { book, ids as I, insert, rejected, stamp, suite } from '../helpers/schema-fixture.js';
const f = suite();
async function verifyRange(id: string, start: string, end: string, minutes: number) {
  const { rows } = await f.c.query(
    'SELECT lower(during)=start_at AND upper(during)=end_at AND lower_inc(during) AND NOT upper_inc(during) AS exact,start_at,end_at,duration_minutes FROM appointments WHERE id=$1',
    [id],
  );
  expect(rows).toEqual([
    { exact: true, start_at: new Date(start), end_at: new Date(end), duration_minutes: minutes },
  ]);
}
it('DURATION-VALID', async () => {
  for (const zone of ['UTC', 'Europe/London']) {
    await f.c.query("SELECT set_config('TimeZone',$1,false)", [zone]);
    for (const [service, minutes, start, end] of [
      [I.S60, 60, '09:00', '10:00'],
      [I.S30, 30, '10:00', '10:30'],
      [I.S120, 120, '10:30', '12:30'],
    ] as const) {
      const id = randomUUID();
      await book(f.c, {
        id,
        service_type_id: service,
        duration_minutes: minutes,
        start_at: stamp(start),
        end_at: stamp(end),
      });
      await verifyRange(id, stamp(start), stamp(end), minutes);
    }
    await f.c.query('DELETE FROM appointments');
  }
});
it.each([
  ['DURATION-SHORT', 60, '23514', 'appt_duration_exact_ck'],
  ['DURATION-FORGED', 5, '23503', 'appt_service_duration_fk'],
] as const)('%s', async (_, minutes, code, name) => {
  await rejected(book(f.c, { end_at: stamp('09:05'), duration_minutes: minutes }), code, name);
  expect((await f.c.query('SELECT id FROM appointments')).rows).toEqual([]);
});
it('DURATION-NULL', async () => {
  await expect(book(f.c, { duration_minutes: null })).rejects.toMatchObject({
    code: '23502',
    table: 'appointments',
    column: 'duration_minutes',
  });
});
const service = (minutes: number) =>
  insert(f.c, 'service_types', {
    id: randomUUID(),
    dealership_id: I.D1,
    name: 'Boundary',
    minutes,
  });
it('DURATION-POSITIVE', async () => {
  for (const n of [0, -1]) await rejected(service(n), '23514', 'service_types_minutes_ck');
  await rejected(
    book(f.c, { duration_minutes: 0, end_at: stamp('09:00') }),
    '23514',
    'appt_duration_positive_ck',
    'appt_interval_positive_ck',
  );
});
it('DURATION-BOUNDS', async () => {
  for (const bound of [1, 1440]) {
    const {
      rows: [{ id }],
    } = await service(bound);
    const unused = (await service(60)).rows[0].id;
    expect(
      (
        await f.c.query('UPDATE service_types SET minutes=$1 WHERE id=$2 RETURNING minutes', [
          bound,
          unused,
        ])
      ).rows,
    ).toEqual([{ minutes: bound }]);
    for (const invalid of [0, 1441]) {
      await rejected(service(invalid), '23514', 'service_types_minutes_ck');
      await rejected(
        f.c.query('UPDATE service_types SET minutes=$1 WHERE id=$2', [invalid, id]),
        '23514',
        'service_types_minutes_ck',
      );
    }
    await insert(f.c, 'technician_skills', {
      dealership_id: I.D1,
      service_type_id: id,
      technician_id: I.T11,
    });
    const start = stamp('09:00'),
      end = new Date(Date.parse(start) + bound * 60000).toISOString(),
      a = randomUUID();
    await book(f.c, {
      id: a,
      service_type_id: id,
      duration_minutes: bound,
      start_at: start,
      end_at: end,
    });
    await verifyRange(a, start, end, bound);
    await f.c.query('DELETE FROM appointments');
  }
});
it('DURATION-VERSION', async () => {
  const id = randomUUID();
  await book(f.c, { id });
  await rejected(
    f.c.query('UPDATE service_types SET minutes=90 WHERE id=$1', [I.S60]),
    '23503',
    'appt_service_duration_fk',
  );
  const {
    rows: [{ id: newId }],
  } = await service(90);
  await insert(f.c, 'technician_skills', {
    dealership_id: I.D1,
    technician_id: I.T11,
    service_type_id: newId,
  });
  await book(f.c, {
    service_type_id: newId,
    duration_minutes: 90,
    start_at: stamp('11:00'),
    end_at: stamp('12:30'),
  });
  await f.c.query('UPDATE appointments SET start_at=$1,end_at=$2 WHERE id=$3', [
    stamp('10:00'),
    stamp('11:00'),
    id,
  ]);
  await verifyRange(id, stamp('10:00'), stamp('11:00'), 60);
  expect((await f.c.query('SELECT minutes FROM service_types WHERE id=$1', [I.S60])).rows).toEqual([
    { minutes: 60 },
  ]);
});
it('DURATION-UNUSED-CORRECTION', async () => {
  const update = (n: number) =>
    f.c.query('UPDATE service_types SET minutes=$1 WHERE id=$2', [n, I.S90]);
  await update(45);
  const id = randomUUID();
  await book(f.c, { id, service_type_id: I.S90, duration_minutes: 45, end_at: stamp('09:45') });
  await rejected(update(60), '23503', 'appt_service_duration_fk');
  await verifyRange(id, stamp('09:00'), stamp('09:45'), 45);
  expect((await f.c.query('SELECT minutes FROM service_types WHERE id=$1', [I.S90])).rows).toEqual([
    { minutes: 45 },
  ]);
});
it('DURATION-ELAPSED', async () => {
  for (const zone of ['UTC', 'Europe/London', 'Australia/Lord_Howe']) {
    await f.c.query("SELECT set_config('TimeZone',$1,false)", [zone]);
    for (const start of ['2026-03-29T00:30:00Z', '2026-10-03T15:00:00Z']) {
      const end = new Date(Date.parse(start) + 3600000).toISOString(),
        id = randomUUID();
      await book(f.c, { id, start_at: start, end_at: end });
      await verifyRange(id, start, end, 60);
    }
    await f.c.query('DELETE FROM appointments');
  }
});
it('DURING-DIRECT-WRITE', async () => {
  const correct = '[2026-12-01 09:00Z,2026-12-01 10:00Z)';
  for (const during of [correct, 'empty']) await rejected(book(f.c, { during }), '428C9');
  const id = randomUUID();
  await book(f.c, { id });
  await rejected(f.c.query("UPDATE appointments SET during='empty' WHERE id=$1", [id]), '428C9');
  await verifyRange(id, stamp('09:00'), stamp('10:00'), 60);
});
it('DURING-GENERATED', async () => {
  const id = randomUUID();
  await book(f.c, { id });
  await verifyRange(id, stamp('09:00'), stamp('10:00'), 60);
  const c = await f.connect('observer');
  await f.c.query('UPDATE appointments SET start_at=$1,end_at=$2 WHERE id=$3', [
    stamp('11:00'),
    stamp('12:00'),
    id,
  ]);
  await verifyRange(id, stamp('11:00'), stamp('12:00'), 60);
  const other = randomUUID();
  await c.query(
    'INSERT INTO appointments(id,dealership_id,customer_id,vehicle_id,service_type_id,technician_id,bay_id,duration_minutes,start_at,end_at,during) VALUES ($1,$2,$3,$4,$5,$6,$7,60,$8,$9,DEFAULT)',
    [other, I.D1, I.C11, I.V11, I.S60, I.T11, I.B11, stamp('09:00'), stamp('10:00')],
  );
  await verifyRange(other, stamp('09:00'), stamp('10:00'), 60);
});
it('APPT-FINITE', async () => {
  await rejected(book(f.c, { created_at: 'infinity' }), '23514', 'appt_finite_ck');
  await rejected(
    book(f.c, { status: 'cancelled', cancelled_at: '-infinity' }),
    '23514',
    'appt_finite_ck',
  );
  for (const v of ['infinity', '-infinity'])
    await rejected(
      book(f.c, { start_at: v, end_at: v }),
      '23514',
      'appt_finite_ck',
      'appt_interval_positive_ck',
    );
  expect(
    (
      await f.c.query(
        "SELECT pg_get_constraintdef(oid) def FROM pg_constraint WHERE conname='appt_finite_ck'",
      )
    ).rows[0]?.def,
  ).toContain('isfinite(start_at)');
});
it('APPT-INTERVAL', async () => {
  await rejected(book(f.c, { end_at: stamp('08:59') }), '22000');
  await rejected(
    book(f.c, { end_at: stamp('09:00') }),
    '23514',
    'appt_interval_positive_ck',
    'appt_duration_exact_ck',
  );
});
it('APPT-STATUS', async () => {
  await rejected(
    book(f.c, { status: 'held' }),
    '23514',
    'appt_status_ck',
    'appt_cancelled_state_ck',
  );
  await rejected(book(f.c, { cancelled_at: stamp('08:00') }), '23514', 'appt_cancelled_state_ck');
  await rejected(book(f.c, { status: 'cancelled' }), '23514', 'appt_cancelled_state_ck');
  await rejected(book(f.c, { version: 0 }), '23514', 'appt_version_ck');
  expect((await book(f.c, { status: 'cancelled', cancelled_at: stamp('08:00') })).rowCount).toBe(1);
});
