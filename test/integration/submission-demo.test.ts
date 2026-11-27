import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bookingFixture } from '../helpers/booking-fixture.js';

const fixture = bookingFixture();
it.each(['booking', 'idempotency'])(
  'T9-DEMO records the authenticated %s transaction',
  async (scenario) => {
    const env = {
      ...process.env,
      API_URL: fixture.base,
      DEMO_AUTHORIZATION: fixture.authorization(),
    };
    const run = promisify(execFile);
    const target = process.env.KEYLOOP_T9_RECORD_DIR;
    const result = target
      ? await run(
          'python3',
          [
            'tools/media/capture_terminal.py',
            'docs/evidence/features/' + scenario + '.tape',
            resolve(target, scenario + '.mp4'),
          ],
          { env, timeout: 150000 },
        )
      : await run(process.execPath, ['scripts/demo-lifecycle.mjs', scenario], { env });
    console.log(result.stdout);
    expect(await fixture.counts()).toEqual({ appointments: 1, events: 1, keys: 1 });
  },
  180000,
);
