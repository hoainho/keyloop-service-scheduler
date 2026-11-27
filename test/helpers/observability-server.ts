import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { beforeAll } from 'vitest';
import { jwtEnv } from './jwt-fixture.js';

beforeAll(() => {
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
});

export async function server(databaseUrl: string, extra: Record<string, string> = {}) {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const [node, ...args] = (scripts.start as string).split(' ');
  if (node !== 'node') throw new Error('expected production Node entry point');
  const child = spawn(process.execPath, args, {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: databaseUrl,
      PORT: '0',
      METRICS_PORT: '0',
      ...jwtEnv,
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const timeout = setTimeout(() => child.kill('SIGKILL'), 25000);
  const close = async () => {
    child.kill('SIGTERM');
    await exited;
    clearTimeout(timeout);
  };
  try {
    for (;;) {
      const line = logs
        .split('\n')
        .slice(0, -1)
        .find((s) => s.includes('"event":"ready"'));
      if (line) {
        const ready = JSON.parse(line);
        return {
          url: 'http://127.0.0.1:' + ready.port,
          ready,
          logs: () => logs,
          close,
          child,
          exited,
        };
      }
      await Promise.race([
        once(child.stdout, 'data'),
        exited.then(() => {
          throw new Error('server exited: ' + stderr);
        }),
      ]);
    }
  } catch (error) {
    await close();
    throw error;
  }
}
