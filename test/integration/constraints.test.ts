import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  book,
  canonical,
  conflicts,
  ids,
  overlap,
  scenarios,
  observeBlock,
  rejected,
  stamp,
  suite,
} from '../helpers/schema-fixture.js';
const f = suite();
for (const { resource, title, patch } of conflicts.filter((c) => c.resource !== 'vehicle')) {
  it.each(scenarios)(title + ' %s', async (s) => overlap(f.c, resource, patch, s));
}
it('EXACT-DUPLICATE-ALLOCATION', async () => {
  await book(f.c);
  await rejected(book(f.c), '23P01', ...conflicts.map((x) => 'appt_' + x.resource + '_no_overlap'));
});
it('DISTINCT-RESOURCES', async () => {
  await book(f.c);
  await book(f.c, {
    bay_id: ids.B12,
    technician_id: ids.T12,
    vehicle_id: ids.V12,
    customer_id: ids.C12,
  });
  const observer = await f.connect('observer');
  expect(
    (
      await observer.query(
        'SELECT count(*)::int n FROM appointments WHERE during @> $1::timestamptz',
        [stamp('09:30')],
      )
    ).rows,
  ).toEqual([{ n: 2 }]);
});
for (const { resource, patch } of conflicts) {
  for (const release of ['COMMIT', 'ROLLBACK']) {
    it(`EXCLUSION-WAIT-${release} ${resource}`, async () => {
      const a = f.c,
        b = await f.connect('contender'),
        observer = await f.connect('observer');
      const pid = async (c: typeof a) =>
        (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const pa = await pid(a),
        pb = await pid(b),
        idA = randomUUID(),
        idB = randomUUID();
      await a.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await b.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      let settled = false;
      try {
        await book(a, { id: idA });
        const pending = book(b, { id: idB, ...patch })
          .then(
            () => null,
            (e) => e,
          )
          .finally(() => {
            settled = true;
          });
        await observeBlock(observer, pb, pa, () => settled);
        await a.query(release);
        const err = await pending;
        if (release === 'COMMIT') {
          expect(err).toMatchObject({
            code: '23P01',
            constraint: 'appt_' + resource + '_no_overlap',
          });
          await b.query('ROLLBACK');
        } else {
          expect(err).toBeNull();
          await b.query('COMMIT');
        }
        expect((await observer.query('SELECT id FROM appointments')).rows).toEqual([
          { id: release === 'COMMIT' ? idA : idB },
        ]);
      } finally {
        await a.query('ROLLBACK');
        await b.query('ROLLBACK');
      }
    });
  }
}
it.each(['INSERT SELECT', 'COPY'])('SQL-ENTRY-POINTS %s', async (mode) => {
  const c = f.c;
  await book(c);
  const keys = Object.keys(canonical()),
    columns = keys.join(',');
  await c.query(`CREATE TEMP TABLE candidate AS SELECT ${columns} FROM appointments WITH NO DATA`);
  async function attempt(start: string, end: string) {
    const row = {
      ...canonical(),
      ...conflicts[0].patch,
      start_at: stamp(start),
      end_at: stamp(end),
    };
    await c.query('DELETE FROM candidate');
    await c.query(
      `INSERT INTO candidate (${columns}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')})`,
      Object.values(row),
    );
    if (mode === 'COPY') {
      const filename = '/tmp/' + randomUUID() + '.csv';
      await c.query(`COPY candidate TO '${filename}' CSV`);
      return c.query(`COPY appointments (${columns}) FROM '${filename}' CSV`);
    }
    return c.query(`INSERT INTO appointments (${columns}) SELECT ${columns} FROM candidate`);
  }
  await attempt('10:00', '11:00');
  await rejected(attempt('12:00', '12:05'), '23514', 'appt_duration_exact_ck');
  await rejected(attempt('09:00', '10:00'), '23P01', 'appt_bay_no_overlap');
});
