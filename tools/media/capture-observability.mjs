import assert from 'node:assert/strict';
import { chromium } from '../../.tools/browser/node_modules/playwright/index.mjs';
const [trace, dashboard, metrics] = process.argv.slice(2, 5).map((raw) => {
  const url = new URL(raw);
  assert.equal(url.protocol, 'http:');
  assert.equal(url.hostname, '127.0.0.1');
  return url;
});
const grafanaOnly = process.argv.includes('--grafana-only');
const video = process.argv.includes('--video');
const browser = await chromium.launch();
try {
  assert.equal(browser.version(), '141.0.7390.37');
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    ...(video
      ? { recordVideo: { dir: 'reports/t9-browser', size: { width: 1440, height: 960 } } }
      : {}),
  });
  const page = await context.newPage();
  const origins = new Set([trace.origin, dashboard.origin, metrics.origin]);
  await page.route('**/*', (route) =>
    origins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  );
  await page.goto(trace.href);
  await page.getByText('booking.create', { exact: false }).first().waitFor();
  await page.getByText('outbox.enqueue', { exact: false }).first().waitFor();
  if (!video && !grafanaOnly) await page.screenshot({ path: 'docs/evidence/T7/jaeger.png' });
  if (video) await page.waitForTimeout(3500);
  const pendingEvents = page.waitForResponse(async (response) => {
    if (!response.url().includes('/api/ds/query') || !response.ok()) return false;
    try {
      const body = await response.json();
      return Object.values(body.results).some((r) =>
        r.frames?.some(
          (f) =>
            f.schema?.meta?.executedQueryString?.includes('keyloop_outbox_pending') &&
            f.data.values.some((v) => v.includes(3)),
        ),
      );
    } catch {
      return false;
    }
  });
  pendingEvents.catch(() => undefined);
  await page.goto(dashboard.href);
  await page.getByText('Pending outbox events', { exact: true }).first().waitFor();
  const fraction = page.getByText(/^33\.3\s*%$/);
  await fraction.waitFor();
  console.log('Grafana booking conflict rate:', await fraction.innerText());
  await pendingEvents;
  if (video) await page.waitForTimeout(4500);
  else await page.screenshot({ path: 'docs/evidence/T7/conflict-rate/grafana.png' });
  await page.goto(metrics.href);
  const text = await page.locator('body').innerText();
  assert.ok(text.includes('keyloop_outbox_pending 3'));
  assert.ok(text.includes('keyloop_booking_conflicts_total 1'));
  await page.evaluate(() => globalThis.find('keyloop_bookings_created_total'));
  assert.ok(text.split('\n').includes('keyloop_booking_requests_total 3'));
  if (!video && !grafanaOnly) await page.screenshot({ path: 'docs/evidence/T7/metrics.png' });
  if (video) {
    await page.waitForTimeout(2500);
    const recording = page.video();
    await context.close();
    await recording.saveAs('docs/evidence/features/observability.webm');
    await recording.delete();
  }
  console.log(
    'Verified linked booking and enqueue spans, provisioned dashboard results, and live management counters with Chromium ' +
      browser.version(),
  );
} finally {
  await browser.close();
}
