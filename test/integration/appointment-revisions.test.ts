import { expect, it } from 'vitest';
import { loadFiles } from '../../scripts/db/migrations.mjs';
import { book, envelope, insert, ids, rejected, suite } from '../helpers/schema-fixture.js';
const db = suite();
async function upgrade() {
  const files = await loadFiles();
  for (const migration of files.slice(1)) await db.c.query(migration.up);
}
it('REVISION-BACKFILL migrates a real existing Confirmed v1 snapshot; rejects wrong and missing revision tuples by name', async () => {
  const {
    rows: [row],
  } = await book(db.c);
  await insert(db.c, 'outbox_events', envelope(row.id));
  await upgrade();
  expect(
    (await db.c.query("SELECT to_regclass('public.appointment_revisions') relation")).rows[0]
      .relation,
  ).toBe('appointment_revisions');
  const snapshot = (
    await db.c.query('SELECT * FROM appointment_revisions WHERE appointment_id=$1', [row.id])
  ).rows;
  expect(snapshot).toMatchObject([
    {
      appointment_id: row.id,
      dealership_id: ids.D1,
      version: 1,
      status: 'confirmed',
      service_type_id: row.service_type_id,
      duration_minutes: row.duration_minutes,
      start_at: row.start_at,
      end_at: row.end_at,
    },
  ]);
  const other = (await book(db.c, { start_at: '2026-12-01T13:00Z', end_at: '2026-12-01T14:00Z' }))
    .rows[0];
  for (const id of [row.id, other.id])
    await rejected(
      insert(db.c, 'outbox_events', {
        ...envelope(id),
        appointment_version: 2,
        event_type: 'AppointmentRescheduled',
      }),
      '23503',
      'outbox_revision_fk',
    );
  expect(
    (
      await db.c.query(
        "SELECT confupdtype,confdeltype,condeferrable FROM pg_constraint WHERE conname='outbox_revision_fk'",
      )
    ).rows,
  ).toEqual([{ confupdtype: 'r', confdeltype: 'r', condeferrable: false }]);
  await rejected(
    db.c.query('DELETE FROM appointment_revisions WHERE appointment_id=$1', [row.id]),
    '23503',
    'outbox_revision_fk',
  );
  await rejected(
    db.c.query('UPDATE appointment_revisions SET version=2 WHERE appointment_id=$1', [row.id]),
    '23503',
    'outbox_revision_fk',
  );
  await expect(
    db.c.query('UPDATE appointment_revisions SET duration_minutes=90 WHERE appointment_id=$1', [
      row.id,
    ]),
  ).rejects.toThrow();
});
it('REVISION-BACKFILL refuses an unreconstructible historical confirmation', async () => {
  const {
    rows: [row],
  } = await book(db.c);
  await insert(db.c, 'outbox_events', envelope(row.id));
  await db.c.query(
    "UPDATE appointments SET start_at=start_at+interval '2 hours',end_at=end_at+interval '2 hours',version=2 WHERE id=$1",
    [row.id],
  );
  await rejected(upgrade(), '23503', 'outbox_revision_fk');
  expect(
    (await db.c.query("SELECT to_regclass('public.appointment_revisions') relation")).rows[0]
      .relation,
  ).toBeNull();
});
