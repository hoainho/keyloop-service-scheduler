import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { removeOwned } from '../../scripts/lib/owned.mjs';

const folder = 'observability';
const yaml = (path) => parse(readFileSync(path, 'utf8'));
const owner = randomUUID();
const docker = (args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120000 }).trim();
function promtool(image, dir, args) {
  const id = docker([
    'create',
    '--label',
    'keyloop.owner=' + owner,
    '--tmpfs',
    '/prometheus',
    '--network',
    'none',
    '--entrypoint',
    '/bin/promtool',
    '-v',
    dir + ':/rules:ro',
    '-w',
    '/rules',
    image,
    ...args,
  ]);
  try {
    const run = spawnSync('docker', ['start', '-a', id], { encoding: 'utf8', timeout: 60000 });
    if (run.error) throw run.error;
    process.stdout.write(run.stdout + run.stderr);
    assert.equal(run.status, 0, 'promtool rejected ' + args.join(' '));
    assert.equal(docker(['inspect', '-f', '{{.State.ExitCode}}', id]), '0');
  } finally {
    assert.equal(
      removeOwned({ run: docker, kind: 'container', id, label: 'keyloop.owner', value: owner }),
      'removed',
    );
  }
}

if (process.argv[2] === '--self-test') {
  for (const [fixture, diagnostic] of [
    ['malformed-alert', /KeyloopHighErrorRate.*could not parse expression/],
    ['inert-alert', /alertname: KeyloopHighErrorRate[\s\S]*got:\[\]/],
  ]) {
    const result = spawnSync(process.execPath, [process.argv[1], '--fixture', fixture], {
      encoding: 'utf8',
      timeout: 120000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout + result.stderr, diagnostic);
    console.log(fixture + ' rejected by promtool with expected diagnostic');
  }
  process.exit(0);
}
const services = yaml('compose.yaml').services;
for (const service of ['scheduler', 'prometheus', 'jaeger', 'grafana']) {
  const s = new Map(Object.entries(services)).get(service);
  assert.ok(s, 'missing opt-in Compose service ' + service);
  assert.deepEqual(s.profiles, ['observability']);
  assert.match(s.image, /@sha256:[a-f0-9]{64}$/);
  assert.ok(s.ports.every((p) => p.startsWith('127.0.0.1:')));
}
assert.equal(services.scheduler.environment.METRICS_HOST, '0.0.0.0');
assert.ok(services.scheduler.ports.some((p) => p.endsWith(':9090')));
const scrape = yaml(folder + '/prometheus.yml');
assert.ok(
  scrape.scrape_configs.some((j) =>
    j.static_configs.some((s) => s.targets.includes('scheduler:9090')),
  ),
);
assert.deepEqual(scrape.rule_files, ['/etc/prometheus/alerts.yml']);
const dashboard = JSON.parse(readFileSync(folder + '/dashboards/scheduler.json', 'utf8'));
assert.ok(
  yaml(folder + '/provisioning/dashboards/local.yml').providers.some(
    (p) => p.options.path === '/var/lib/grafana/dashboards',
  ),
);
assert.ok(
  yaml(folder + '/provisioning/datasources/local.yml').datasources.some(
    (ds) => ds.uid === 'keyloop-prometheus' && ds.url === 'http://prometheus:9090',
  ),
);
const conflictPanel = dashboard.panels.find((p) =>
  p.targets.some((t) => t.expr.includes('keyloop_booking_conflicts_total')),
);
const fractionFixture = yaml(folder + '/alert-tests.yml').tests.find((t) =>
  t.name.startsWith('Booking fraction'),
);
assert.equal(
  conflictPanel?.targets[0].expr,
  fractionFixture.promql_expr_test[0].expr,
  'dashboard must use the tested booking fraction',
);
const expressions = dashboard.panels.flatMap((p) => p.targets.map((t) => t.expr)).join('\n');
for (const term of [
  'keyloop_http_requests_total',
  'histogram_quantile(0.95',
  'histogram_quantile(0.99',
  'keyloop_booking_conflicts_total',
  'keyloop_outbox_pending',
  'keyloop_outbox_oldest_seconds',
])
  assert.ok(expressions.includes(term), 'dashboard missing ' + term);
assert.ok(existsSync(folder + '/alerts.yml'), 'missing alert rules');
const scratch = mkdtempSync(join(tmpdir(), 'keyloop-promtool-'));
try {
  chmodSync(scratch, 0o755); // The pinned promtool image runs as nobody on Linux.
  const rules = yaml(folder + '/alerts.yml');
  const fixture = process.argv[3];
  if (fixture) {
    assert.ok(['malformed-alert', 'inert-alert'].includes(fixture));
    rules.groups[0].rules[0].expr = fixture === 'inert-alert' ? 'vector(0) > 1' : '(';
  }
  writeFileSync(join(scratch, 'alerts.yml'), stringify(rules));
  copyFileSync(folder + '/alert-tests.yml', join(scratch, 'alert-tests.yml'));
  promtool(services.prometheus.image, scratch, ['check', 'rules', 'alerts.yml']);
  promtool(services.prometheus.image, scratch, ['test', 'rules', 'alert-tests.yml']);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
