import assert from 'node:assert/strict';

const migration = null; // T2's owned PostgreSQL fixture already implements these five constraints.
const booking = 'src/adapters/booking-postgres.ts';
const ordering = 'booking-ordering';
const accepted = 'SQL unexpectedly accepted the write';
function replace(text, from, to) {
  assert.equal(text.split(from).length, 2, 'expected exactly one mutation anchor: ' + from);
  return text.replace(from, () => to);
}
function staleRead(text) {
  let changed = replace(
    text,
    '  const { body, namespace } = request;',
    '  let earlier: Awaited<ReturnType<typeof readSchedule>>;\n  const { body, namespace } = request;',
  );
  changed = replace(
    changed,
    '      return lockDealer(c, tenant);',
    `      const zone = (await c.query('SELECT timezone FROM public.dealerships WHERE id=$1',[tenant])).rows[0].timezone;
      earlier = await readSchedule(c, calendar, body, zone);
      return lockDealer(c, tenant);`,
  );
  return replace(
    changed,
    '      return readSchedule(c, calendar, body, timeZone);',
    '      return earlier;',
  );
}
const cases = [
  [migration, 'constraints', 'BAY-OVERLAP equal', accepted, 'bay'],
  [migration, 'constraints', 'TECH-OVERLAP equal', accepted, 'technician'],
  [migration, 'duration', 'DURATION-SHORT', accepted, 'exact'],
  [migration, 'duration', 'DURATION-FORGED', accepted, 'snapshot'],
  [
    'src/adapters/lifecycle-postgres.ts',
    'tenant-auth',
    'SUBJECT-SCOPE',
    'expected 200 to be 404',
    (text) =>
      replace(
        replace(text, 'WHERE dealership_id=$1 AND id=$2` +', 'WHERE id=$1` +'),
        '    [tenant, id],',
        '    [id],',
      ),
  ],
  [
    booking,
    'outbox',
    'EVENT-IFF-COMMIT',
    'expected 201 to be 500',
    (text) =>
      replace(
        text,
        "await enqueue(c, tenant, appointmentId, 1, 'AppointmentConfirmed', requestId);",
        'return;',
      ),
  ],
  [
    booking,
    ordering,
    'LOCK-BEFORE-OCCUPANCY',
    'to be type of',
    (text) => replace(text, "WHERE id=$1 FOR NO KEY UPDATE'", "WHERE id=$1'"),
  ],
  [
    'src/adapters/booking-transaction.ts',
    ordering,
    'RC-AFTER-LOCK',
    'to deeply equal',
    (text) =>
      replace(
        text,
        'BEGIN ISOLATION LEVEL READ COMMITTED',
        'BEGIN ISOLATION LEVEL REPEATABLE READ',
      ),
  ],
  [booking, ordering, 'NO-INTERNAL-EXCLUSION-RETRY', "expected '2' to be '1'", staleRead],
  [migration, 'vehicle-constraints', 'VEHICLE-OVERLAP equal', accepted, 'vehicle'],
];
export const omissions = new Map(
  cases.map(([file, test, title, diagnostic, mutate], index) => [
    'SQL-MUT-' + String(index + 1).padStart(2, '0'),
    { file, test, title, diagnostic, mutate },
  ]),
);
