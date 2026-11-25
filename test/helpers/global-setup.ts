// Prints the evidence header for the selected image mode and, in the Ryuk-off diagnostic
// mode, sweeps only the containers this run labelled as its own after the suite.
import { describeImageMode } from './images.js';
import { docker, OWNER_LABEL, RUN_ID } from './pg-fixture.js';

export default function setup(): () => Promise<void> {
  process.env.KEYLOOP_TEST_RUN_ID = RUN_ID;
  process.stderr.write(`${describeImageMode(process.env)}\n`);
  return async () => {
    if (process.env.KEYLOOP_LOCAL_IMAGE_MODE !== 'alternate-pg16') return;
    const ids = (await docker('ps', '-aq', '--filter', `label=${OWNER_LABEL}=${RUN_ID}`))
      .split('\n')
      .filter(Boolean);
    for (const id of ids) await docker('rm', '-f', '-v', id).catch(() => undefined);
  };
}
