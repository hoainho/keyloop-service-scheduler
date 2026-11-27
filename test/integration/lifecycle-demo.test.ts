import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bookingFixture } from '../helpers/booking-fixture.js';
const f = bookingFixture();
it.each(['cancel', 'reschedule'] as const)(
  'LIFECYCLE-DEMO records live %s and verifies committed cardinality',
  async (scenario) => {
    const env = { ...process.env, API_URL: f.base, DEMO_AUTHORIZATION: f.authorization() };
    const directory = process.env.KEYLOOP_T5_RECORD_DIR;
    const run = promisify(execFile);
    const { stdout } = directory
      ? await run(
          'python3',
          [
            'tools/media/capture_terminal.py',
            'docs/evidence/T5/' + scenario + '.tape',
            resolve(directory, scenario + '.mp4'),
          ],
          { env, timeout: 150000 },
        )
      : await run(process.execPath, ['scripts/demo-lifecycle.mjs', scenario], { env });
    console.log(stdout);
    expect(await f.counts()).toEqual(
      scenario === 'cancel'
        ? { appointments: 2, events: 3, keys: 2 }
        : { appointments: 1, events: 2, keys: 2 },
    );
    const rows = (
      await f.db.c.query(
        'SELECT version,status,start_at,end_at FROM appointment_revisions ORDER BY start_at,version',
      )
    ).rows;
    console.log('Committed revision snapshots', rows);
    expect(rows).toHaveLength(scenario === 'cancel' ? 3 : 2);
  },
  180000,
);
