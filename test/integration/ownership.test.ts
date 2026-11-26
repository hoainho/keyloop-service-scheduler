import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { sweepOwned } from '../../scripts/lib/owned.mjs';
import {
  OWNER_LABEL,
  RUN_ID,
  SETUP_LABEL,
  dockerSync,
  removeOwnedContainer,
  startDatabaseWithProxy,
  type StartedDatabase,
} from '../helpers/pg-fixture.js';

const DECOY_LABEL = 'keyloop.test.decoy';
const started: StartedDatabase[] = [];
const decoys: Array<{ id: string; label: string; value: string }> = [];

afterEach(async () => {
  for (const s of started.splice(0)) {
    await s.proxy.close().catch(() => undefined);
    await s.db.dispose();
  }
  // Decoys are containers THIS test created; each is removed by its exact ID and own label.
  for (const d of decoys.splice(0)) removeOwnedContainer(d.id, d.label, d.value);
});

const labelsOf = (id: string): Record<string, string> =>
  JSON.parse(dockerSync(['inspect', '-f', '{{json .Config.Labels}}', id])) as Record<
    string,
    string
  >;
const label = (labels: Record<string, string>, key: string): string | undefined =>
  Object.entries(labels).find(([name]) => name === key)?.[1];
const exists = (id: string): boolean => {
  try {
    dockerSync(['inspect', '-f', '{{.Id}}', id]);
    return true;
  } catch {
    return false;
  }
};

describe('Keyloop-created resources carry an owner label and are cleaned by exact ID plus label', () => {
  it('T0-OWN the database container carries the per-run owner and setup labels', async () => {
    const s = await startDatabaseWithProxy();
    started.push(s);
    const labels = labelsOf(s.db.id);
    process.stderr.write(
      `ownership: observed labels on ${s.db.id.slice(0, 12)}: ${OWNER_LABEL}=${label(labels, OWNER_LABEL)} ${SETUP_LABEL}=${label(labels, SETUP_LABEL)}\n`,
    );
    expect(label(labels, OWNER_LABEL)).toBe(RUN_ID);
    expect(label(labels, SETUP_LABEL)).toMatch(/^[0-9a-f]{10}$/);
  }, 90_000);

  it('T0-OWN cleanup removes the owned container and leaves labelled-differently and unlabelled decoys alone', async () => {
    const s = await startDatabaseWithProxy();
    started.push(s);
    const other = randomBytes(5).toString('hex');
    const foreign = dockerSync([
      'create',
      '--label',
      `${OWNER_LABEL}=foreign-${other}`,
      s.db.image,
    ]);
    decoys.push({ id: foreign, label: OWNER_LABEL, value: `foreign-${other}` });
    const unlabelled = dockerSync(['create', '--label', `${DECOY_LABEL}=${other}`, s.db.image]);
    decoys.push({ id: unlabelled, label: DECOY_LABEL, value: other });

    const mine = s.db.id;
    expect(removeOwnedContainer(foreign, OWNER_LABEL, RUN_ID)).toBe('skipped');
    expect(removeOwnedContainer(unlabelled, OWNER_LABEL, RUN_ID)).toBe('skipped');
    expect(exists(foreign)).toBe(true);
    expect(exists(unlabelled)).toBe(true);

    await s.proxy.close();
    await s.db.dispose();
    started.splice(0);
    expect(exists(mine)).toBe(false);
    expect(exists(foreign)).toBe(true);
    expect(exists(unlabelled)).toBe(true);
    const swept = sweepOwned({ run: dockerSync, label: OWNER_LABEL, value: RUN_ID });
    process.stderr.write(`ownership: sweep after dispose ${JSON.stringify(swept)}\n`);
    expect(swept.leftovers).toBe(0);
    expect(exists(foreign)).toBe(true);
  }, 90_000);

  it('T0-OWN the Compose smoke labels container, volume and network and leaves none behind', () => {
    const r = spawnSync(process.execPath, ['scripts/smoke-t0.mjs', '--compose'], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    const output = `${r.stdout}${r.stderr}`;
    process.stderr.write(
      `${output
        .split('\n')
        .filter((l) => /compose project|owned (resources|cleanup)/.test(l))
        .join('\n')}\n`,
    );
    expect(output).toMatch(
      /compose project keyloop-smoke-([0-9a-f]{8}) \(owner label keyloop\.owner=\1\)/,
    );
    expect(output).toContain('owned resources: containers=1 volumes=1 networks=1');
    expect(output).toContain(
      'owned cleanup (guarded, per resource): {"containers":1,"volumes":1,"networks":1,"skipped":0,"leftovers":0}',
    );
    expect(r.status).toBe(0);
  }, 150_000);
});
