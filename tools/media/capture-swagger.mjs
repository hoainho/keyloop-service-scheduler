// Optional local media kit installed under .tools/browser. No hosted browser dependency.
import assert from 'node:assert/strict';
import { chromium } from '../../.tools/browser/node_modules/playwright/index.mjs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const submission = process.env.KEYLOOP_T9_SWAGGER === '1';
const base = new URL(process.env.API_URL);
assert.equal(base.hostname, '127.0.0.1');
assert.equal(base.protocol, 'http:');
const browser = await chromium.launch();
const scratch = await mkdtemp(join(tmpdir(), 'keyloop-swagger-'));
try {
  assert.equal(browser.version(), '141.0.7390.37');
  const context = await browser.newContext({
    viewport: { width: 1200, height: 820 },
    recordVideo: { dir: scratch, size: { width: 1200, height: 820 } },
  });
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== base.origin) return route.abort();
    return route.continue({
      headers: { ...route.request().headers(), authorization: process.env.DEMO_AUTHORIZATION },
    });
  });
  const page = await context.newPage();
  await page.goto(new URL('/docs/', base).href);
  await page.getByRole('heading', { name: /Keyloop Service Scheduler/ }).waitFor();
  if (submission) await page.waitForTimeout(2300);
  else await page.screenshot({ path: 'docs/evidence/T6/swagger.png' });
  const operation = page
    .locator('.opblock-get')
    .filter({ has: page.locator('.opblock-summary-path[data-path="/appointments"]') });
  await operation.locator('.opblock-summary-control').click();
  await operation.getByRole('button', { name: 'Try it out' }).click();
  if (submission) await page.waitForTimeout(2300);
  const observed = page.waitForResponse((r) => new URL(r.url()).pathname === '/appointments');
  await operation.getByRole('button', { name: 'Execute', exact: true }).click();
  const response = await observed;
  assert.equal(response.status(), 200);
  assert.equal((await response.json()).appointments[0].status, 'cancelled');
  const result = operation.locator('.live-responses-table');
  await result.waitFor();
  await result.scrollIntoViewIfNeeded();
  if (submission) {
    await result.scrollIntoViewIfNeeded();
    await page.waitForTimeout(4000);
  } else {
    await result.screenshot({ path: 'docs/evidence/T6/swagger-response.png' });
  }
  const observedId = (await response.json()).appointments[0].appointmentId;
  const video = page.video();
  await context.close();
  if (submission) {
    await copyFile(await video.path(), 'docs/evidence/features/swagger.webm');
    console.log(
      'Swagger executed authenticated GET /appointments, returned 200 and the cancelled row',
    );
  } else {
    await copyFile(await video.path(), 'docs/evidence/T6/swagger.webm');
    const isolation = await browser.newContext({
      viewport: { width: 1100, height: 540 },
      recordVideo: { dir: scratch, size: { width: 1100, height: 540 } },
    });
    let credential = process.env.DEMO_AUTHORIZATION;
    await isolation.route('**/*', (route) =>
      new URL(route.request().url()).origin === base.origin
        ? route.continue({ headers: { ...route.request().headers(), authorization: credential } })
        : route.abort(),
    );
    const inspector = await isolation.newPage();
    const target = new URL('/appointments/' + observedId, base);
    assert.equal((await inspector.goto(target.href)).status(), 200);
    await inspector
      .getByText(/"status":"cancelled"/)
      .first()
      .waitFor();
    await inspector.waitForTimeout(1200);
    credential = process.env.DEMO_FOREIGN_AUTHORIZATION;
    assert.equal((await inspector.reload()).status(), 404);
    await inspector
      .getByText(/object_not_found/)
      .first()
      .waitFor();
    await inspector.waitForTimeout(1200);
    const isolationVideo = inspector.video();
    await isolation.close();
    await copyFile(await isolationVideo.path(), 'docs/evidence/T6/tenant-isolation.webm');
    console.log(
      'Same appointment URI returned 200 in its dealership and 404 in the second dealership',
    );
    console.log(
      'Swagger UI executed GET /appointments -> 200 with the cancelled fixture row; Chromium ' +
        browser.version(),
    );
  }
} finally {
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
}
