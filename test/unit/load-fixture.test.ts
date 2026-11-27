import type * as childProcess from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureFlags, fixtureOrigin } from '../../scripts/load/guard.mjs';

const { dockerTool } = vi.hoisted(() => ({ dockerTool: vi.fn() }));
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof childProcess>()),
  execFileSync: dockerTool,
}));
vi.mock('../../tools/delivery/load-native.mjs', () => ({ nativeK6: () => '/unused-k6' }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.resetModules();
});

const owner = 't8-80ec7d9f-33a2-4336-b945-b23362c4f0ee';
const labels = {
  'keyloop.owner': owner,
  'com.docker.compose.project': owner,
  'com.docker.compose.service': 'scheduler',
};
const port = { HostIp: '127.0.0.1', HostPort: '53127' };
const endpoint = (binding = port, tags = labels) => ({
  Config: { Labels: tags, Image: pins.scheduler.ref },
  Image: pins.scheduler.id,
  NetworkSettings: { Ports: { '3000/tcp': [binding] } },
});

it('LOCAL rejects implicit fixtures, target overrides and unknown switches before startup', () => {
  for (const args of [
    [],
    ['--negative-control'],
    ['--local-fixture', '--target=https://example.invalid'],
  ])
    expect(() => fixtureFlags(args, {})).toThrow(/local fixture/i);
  expect(() => fixtureFlags(['--local-fixture'], { API_URL: 'http://127.0.0.1:1' })).toThrow(
    /override/i,
  );
  expect(fixtureFlags(['--local-fixture', '--negative-control'], {})).toEqual({ negative: true });
});

it('LOCAL binds the request origin to the exact owned scheduler publication', () => {
  expect(fixtureOrigin(owner, endpoint(), 'scheduler', pins.scheduler)).toBe(
    'http://127.0.0.1:53127',
  );
  for (const key of Object.keys(labels))
    expect(() =>
      fixtureOrigin(
        owner,
        endpoint(port, { ...labels, [key]: 'another' }),
        'scheduler',
        pins.scheduler,
      ),
    ).toThrow(/identity/i);
  for (const HostIp of ['0.0.0.0', '192.0.2.1', 'localhost', '127.0.0.1.example.invalid'])
    expect(() =>
      fixtureOrigin(owner, endpoint({ ...port, HostIp }), 'scheduler', pins.scheduler),
    ).toThrow(/loopback/i);
});

const pins = {
  scheduler: { ref: 'node:22.22.3@sha256:' + 'a'.repeat(64), id: 'sha256:' + 'b'.repeat(64) },
  db: { ref: 'postgres:16-alpine@sha256:' + 'c'.repeat(64), id: 'sha256:' + 'd'.repeat(64) },
};
const pinnedEndpoint = (service: 'scheduler' | 'db') => {
  const image = service === 'db' ? pins.db : pins.scheduler;
  return {
    Config: {
      Image: image.ref,
      Labels: { ...labels, 'com.docker.compose.service': service },
    },
    Image: image.id,
    NetworkSettings: { Ports: { [service === 'db' ? '5432/tcp' : '3000/tcp']: [port] } },
  };
};

for (const [service, image] of [
  ['db', pins.db],
  ['scheduler', pins.scheduler],
] as const) {
  it(`LOCAL accepts the matching configured pin and daemon image ID for ${service}`, () => {
    expect(fixtureOrigin(owner, pinnedEndpoint(service), service, image)).toBe(
      'http://127.0.0.1:53127',
    );
  });
  for (const mismatch of ['ref', 'id', 'both'] as const) {
    it(`LOCAL refuses ${service} with matching ownership but wrong image ${mismatch}`, () => {
      const inspected = pinnedEndpoint(service);
      if (mismatch !== 'id') inspected.Config.Image = 'unrelated:latest';
      if (mismatch !== 'ref') inspected.Image = 'sha256:' + 'e'.repeat(64);
      expect(() => fixtureOrigin(owner, inspected, service, image)).toThrow(/image/i);
    });
  }
}

for (const key of ['DOCKER_CONFIG', 'DOCKER_CONTEXT', 'DOCKER_HOST', 'DOCKER_TLS_VERIFY']) {
  it(`LOCAL refuses inherited ${key} before even inspecting or provisioning Docker`, async () => {
    vi.stubEnv(key, '/controlled-incompatible-config');
    dockerTool.mockReturnValue('tcp://foreign.invalid:2376');
    const argv = process.argv;
    process.argv = [process.execPath, 'scripts/load/run.mjs', '--local-fixture'];
    try {
      await expect(import('../../scripts/load/run.mjs')).rejects.toThrow(/override/i);
      expect(dockerTool).not.toHaveBeenCalled();
    } finally {
      process.argv = argv;
    }
  });
}

it('LOCAL freezes the inspected local endpoint for Compose and owned cleanup despite context drift', async () => {
  const endpoint = 'unix:///controlled-local.sock';
  let currentContext = endpoint;
  const effective: string[] = [];
  dockerTool.mockImplementation(
    (bin: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
      expect(bin).toBe('docker');
      expect(options.env).toMatchObject({ PATH: process.env.PATH, HOME: process.env.HOME });
      expect(
        Object.keys(options.env ?? {}).some(
          (key) => /^(DOCKER|COMPOSE)_/.test(key) && key !== 'COMPOSE_PROJECT_NAME',
        ),
      ).toBe(false);
      if (args.includes('context')) {
        currentContext = 'tcp://foreign.invalid:2376';
        return endpoint;
      }
      effective.push(args[0] === '--host' ? args[1]! : currentContext);
      if (args.includes('config'))
        return JSON.stringify({
          services: { db: { image: pins.db.ref }, scheduler: { image: pins.scheduler.ref } },
        });
      if (args.includes('up')) throw new Error('fixture provisioning sentinel');
      return '';
    },
  );
  const argv = process.argv;
  process.argv = [process.execPath, 'scripts/load/run.mjs', '--local-fixture'];
  try {
    await expect(import('../../scripts/load/run.mjs')).rejects.toThrow(
      'fixture provisioning sentinel',
    );
    expect(effective.length).toBeGreaterThan(0);
    expect(effective.every((selection) => selection === endpoint)).toBe(true);
  } finally {
    process.argv = argv;
  }
});
