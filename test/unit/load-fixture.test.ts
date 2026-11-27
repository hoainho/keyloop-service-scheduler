import { expect, it } from 'vitest';
import { fixtureFlags, fixtureOrigin } from '../../scripts/load/guard.mjs';

const owner = 't8-80ec7d9f-33a2-4336-b945-b23362c4f0ee';
const labels = {
  'keyloop.owner': owner,
  'com.docker.compose.project': owner,
  'com.docker.compose.service': 'scheduler',
};
const port = { HostIp: '127.0.0.1', HostPort: '53127' };
const endpoint = (binding = port, tags = labels) => ({
  Config: { Labels: tags },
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
  expect(fixtureOrigin(owner, endpoint())).toBe('http://127.0.0.1:53127');
  for (const key of Object.keys(labels))
    expect(() => fixtureOrigin(owner, endpoint(port, { ...labels, [key]: 'another' }))).toThrow(
      /identity/i,
    );
  for (const HostIp of ['0.0.0.0', '192.0.2.1', 'localhost', '127.0.0.1.example.invalid'])
    expect(() => fixtureOrigin(owner, endpoint({ ...port, HostIp }))).toThrow(/loopback/i);
});
