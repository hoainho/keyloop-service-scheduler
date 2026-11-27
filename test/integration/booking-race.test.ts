import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { bookingFixture, requestBody } from '../helpers/booking-fixture.js';
import { ids } from '../helpers/schema-fixture.js';
const f = bookingFixture();
export async function raceFleet() {
  await f.db.c.query('DELETE FROM bays WHERE dealership_id=$1 AND id<>$2', [ids.D1, ids.B11]);
  await f.db.c.query('DELETE FROM technician_skills WHERE dealership_id=$1 AND technician_id<>$2', [
    ids.D1,
    ids.T11,
  ]);
  return (
    await f.db.c.query(
      "INSERT INTO vehicles SELECT ('fd000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,$1,$2,'race-' || i FROM generate_series(1,10) i RETURNING id",
      [ids.D1, ids.C11],
    )
  ).rows;
}
it('N10 distinct vehicles and keys contest one pair, one committed appointment and event', async () => {
  const vehicles = await raceFleet();
  const responses = await Promise.all(
    vehicles.map((v) => f.post({ ...requestBody, vehicleId: v.id }, 'race-' + v.id)),
  );
  expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
  expect(
    responses.filter((r) => r.status === 409 && r.body.code === 'slot_unavailable'),
  ).toHaveLength(9);
  expect(await f.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
});

it('RACE-DEMO records ten live POST results on a fresh one-pair fixture', async () => {
  await raceFleet();
  const exec = promisify(execFile),
    output = process.env.KEYLOOP_T4_RECORD_TO;
  if (output) {
    const { stdout, stderr } = await exec(
      'python3',
      ['tools/media/capture_terminal.py', 'docs/evidence/T4/race.tape', output],
      {
        env: { ...process.env, API_URL: f.base, DEMO_AUTHORIZATION: f.authorization() },
        timeout: 150000,
      },
    );
    console.log(stdout, stderr);
  } else {
    const { stdout } = await exec(process.execPath, ['scripts/demo-booking-race.mjs'], {
      env: { ...process.env, API_URL: f.base, DEMO_AUTHORIZATION: f.authorization() },
    });
    console.log(stdout);
    expect(stdout).toContain('201 confirmed: 1');
    expect(stdout).toContain('409 slot_unavailable: 9');
  }
  const counts = await f.counts();
  console.log('Independent SQL counts', counts);
  expect(counts).toEqual({ appointments: 1, events: 1, keys: 1 });
}, 180000);
