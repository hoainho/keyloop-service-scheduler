import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('empty selections are failures', () => {
  it('T0-10 a -t filter that matches nothing exits nonzero', () => {
    const r = spawnSync(
      process.execPath,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        'test/unit/images.test.ts',
        '-t',
        'no-such-test-name-xyz',
      ],
      { encoding: 'utf8', env: { ...process.env, KEYLOOP_TEST_NESTED: '1' } },
    );
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toContain('zero tests executed');
  });
});
