import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { tenantFixture } from '../helpers/tenant-fixture.js';
import { bearer } from '../helpers/jwt-fixture.js';
const f = tenantFixture();
it('CLIENT exercises the curl walkthrough against a fresh listening application', async () => {
  const origin = await f.app.listen({ host: '127.0.0.1', port: 0 });
  const run = promisify(execFile);
  const env = { ...process.env, API_URL: origin, DEMO_AUTHORIZATION: bearer() };
  const { stdout } = await run('bash', ['scripts/demo.sh', '--fixture'], { env });
  console.log(stdout);
  expect(stdout).toContain('30 unauthenticated requests -> 401');
  expect((await f.db.c.query('SELECT status,version FROM appointments')).rows).toEqual([
    { status: 'cancelled', version: 3 },
  ]);
  if (process.env.KEYLOOP_CAPTURE_SWAGGER === '1') {
    const { stdout: receipt } = await run(process.execPath, ['tools/media/capture-swagger.mjs'], {
      env: {
        ...env,
        DEMO_AUTHORIZATION: bearer({ sub: 'swagger-view' }),
        DEMO_FOREIGN_AUTHORIZATION: bearer({
          dealershipId: 'd2000000-0000-0000-0000-000000000002',
        }),
      },
      timeout: 45000,
    });
    console.log(receipt);
  }
}, 65000);
