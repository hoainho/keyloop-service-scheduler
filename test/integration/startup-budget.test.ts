import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DB_PASSWORD,
  docker,
  startDatabaseWithProxy,
  type StartedDatabase,
} from '../helpers/pg-fixture.js';

const started: StartedDatabase[] = [];
afterEach(async () => {
  for (const s of started.splice(0)) {
    await s.proxy.close().catch(() => undefined);
    await s.db.dispose();
  }
});

async function ownedBy(label: string, value: string): Promise<string[]> {
  return (await docker('ps', '-aq', '--filter', `label=${label}=${value}`))
    .split('\n')
    .filter(Boolean);
}

describe('bounded real PostgreSQL setup', () => {
  it('T0-SETUP a healthy setup finishes inside one budget through the final endpoint', async () => {
    const s = await startDatabaseWithProxy({ totalMs: 60_000 });
    started.push(s);
    expect(s.ready.result.value).toBe(1);
    expect(s.ready.elapsedMs).toBeLessThan(60_000);
  }, 90_000);

  it('T0-SETUP a stalled setup fails inside the budget, logs safely and removes its own container', async () => {
    const setupId = randomBytes(5).toString('hex');
    const logs: string[] = [];
    const begun = Date.now();
    let message = '';
    try {
      const s = await startDatabaseWithProxy({
        totalMs: 8_000,
        setupId,
        log: (m) => logs.push(m),
        beforeReady: (proxy) => proxy.stall(),
      });
      started.push(s);
    } catch (error) {
      message = (error as Error).message;
    }
    const elapsed = Date.now() - begun;
    expect(message).toMatch(/not SQL-ready|setup budget exhausted/);
    expect(elapsed).toBeLessThanOrEqual(8_000 + 15_000);
    const text = logs.join('\n');
    expect(text).toContain('startup diagnostics');
    expect(text).toMatch(/database system is ready to accept connections/);
    expect(text).not.toContain(DB_PASSWORD);
    expect(await ownedBy('keyloop.test.setup', setupId)).toEqual([]);
  }, 90_000);

  it('T0-SETUP Compose smoke applies the same budget at command level and removes its project', () => {
    const r = spawnSync(process.execPath, ['scripts/smoke-t0.mjs', '--compose'], {
      encoding: 'utf8',
      env: { ...process.env, KEYLOOP_SETUP_BUDGET_MS: '700' },
      timeout: 60_000,
    });
    const output = `${r.stdout}${r.stderr}`;
    expect(r.status).toBe(1);
    expect(output).toMatch(/setup budget exhausted/);
    const project =
      /compose project (keyloop-smoke-[0-9a-f]+)|project (keyloop-smoke-[0-9a-f]+)/.exec(output);
    expect(project, 'smoke output names its project').not.toBeNull();
    const name = (project?.[1] ?? project?.[2]) as string;
    const left = spawnSync(
      'docker',
      ['ps', '-aq', '--filter', `label=com.docker.compose.project=${name}`],
      {
        encoding: 'utf8',
      },
    );
    expect(left.stdout.trim()).toBe('');
    const volumes = spawnSync(
      'docker',
      ['volume', 'ls', '-q', '--filter', `label=com.docker.compose.project=${name}`],
      {
        encoding: 'utf8',
      },
    );
    expect(volumes.stdout.trim()).toBe('');
    expect(output).not.toContain('keyloop-local-dev');
  }, 90_000);
});
