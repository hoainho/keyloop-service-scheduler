import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { insideRoots } from './safe-path.mjs';
export function measure(bin, phase, fixture, dir, report) {
  const config = insideRoots(join(dir, 'fixture.json'), [dir]);
  writeFileSync(config, JSON.stringify(fixture), { mode: 0o600 });
  writeFileSync(insideRoots(join(dir, 'config.json'), [dir]), '{}');
  const args = [
    '--config',
    join(dir, 'config.json'),
    'run',
    '--no-usage-report',
    '--address',
    '127.0.0.1:0',
    '--quiet',
    '--max-redirects',
    '0',
    '--summary-export',
    insideRoots(join(report, phase + '.json')),
    '-e',
    'FIXTURE=' + config,
    '-e',
    'PHASE=' + phase,
    'scripts/load/workload.js',
  ];
  const result = spawnSync(bin, args, {
    env: { PATH: process.env.PATH, HOME: dir },
    stdio: 'inherit',
    timeout: 380000,
    killSignal: 'SIGKILL',
  });
  console.log('k6', phase, 'exit', result.status, 'signal', result.signal);
  if (result.error || result.signal)
    throw result.error ?? new Error('k6 terminated by ' + result.signal);
  return result.status;
}
