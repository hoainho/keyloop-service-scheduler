// Prints the evidence header for the selected image mode and, in the Ryuk-off diagnostic
// mode, removes after the suite only the resources this run created: exact IDs listed by this
// run's owner label and re-checked against that label before removal (no pattern, no prune).
import { sweepOwned } from '../../scripts/lib/owned.mjs';
import { describeImageMode } from './images.js';
import { dockerSync, OWNER_LABEL, RUN_ID } from './pg-fixture.js';

export default function setup(): () => void {
  process.env.KEYLOOP_TEST_RUN_ID = RUN_ID;
  process.stderr.write(`${describeImageMode(process.env)}\n`);
  return () => {
    if (process.env.KEYLOOP_LOCAL_IMAGE_MODE !== 'alternate-pg16') return;
    const swept = sweepOwned({ run: dockerSync, label: OWNER_LABEL, value: RUN_ID });
    process.stderr.write(
      `owned cleanup (label ${OWNER_LABEL}=${RUN_ID}): ${JSON.stringify(swept)}\n`,
    );
  };
}
