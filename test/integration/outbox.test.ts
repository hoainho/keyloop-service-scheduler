import { expect, it } from 'vitest';
import { bookingFixture } from '../helpers/booking-fixture.js';
const f = bookingFixture();
it('EVENT-IFF-COMMIT and OUTBOX-UUID-CANONICAL survive replay and roll back an outbox write error', async () => {
  await f.db.c.query(
    "ALTER TABLE outbox_events ADD CONSTRAINT fail_event CHECK(event_type <> 'AppointmentConfirmed')",
  );
  expect((await f.post()).status).toBe(500);
  expect(await f.counts()).toEqual({ appointments: 0, events: 0, keys: 0 });
  await f.db.c.query('ALTER TABLE outbox_events DROP CONSTRAINT fail_event');
  const original = await f.post();
  expect(original.status).toBe(201);
  expect(await f.post()).toEqual(original);
  expect(
    (
      await f.db.c.query(
        'SELECT event_type,appointment_version,payload,appointment_id FROM outbox_events',
      )
    ).rows,
  ).toEqual([
    {
      event_type: 'AppointmentConfirmed',
      appointment_version: 1,
      payload: { appointmentId: original.body.appointmentId },
      appointment_id: original.body.appointmentId,
    },
  ]);
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});
