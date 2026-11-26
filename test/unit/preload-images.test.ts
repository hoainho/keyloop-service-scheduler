import { createHash } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import lock from '../../tools/images.lock.json' with { type: 'json' };
import project from '../../tools/images.json' with { type: 'json' };

const fixture = 'scripts/images/fixtures/arm64';
const digest = (bytes: Buffer) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const platform = 'linux/arm64';
const index = readFileSync(join(fixture, 'index.json'));
const descriptor = JSON.parse(index.toString()).manifests[0];
const blob = (id: string) => join('blobs/sha256', id.slice(7));
const manifest = JSON.parse(readFileSync(join(fixture, blob(descriptor.digest)), 'utf8'));
const configId: string = manifest.config.digest;
const configName = configId.slice(7) + '.json';
const config = readFileSync(join(fixture, blob(configId)));
const diffIds: string[] = JSON.parse(config.toString()).rootfs.diff_ids;
const layerNames = ['0.tar', '1.tar'];

describe('T0-19 offline preload', () => {
  let dir: string;
  let source: string;
  let archive: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'preload-'));
    source = join(dir, 'source');
    archive = join(dir, 'image.tar');
    cpSync('scripts/images', join(dir, 'scripts/images'), { recursive: true });
    cpSync('scripts/preload-images.sh', join(dir, 'scripts/preload-images.sh'));
    cpSync(fixture, source, { recursive: true });
    mkdirSync(join(dir, 'tools'));
    // Only the private test installation trusts the synthetic index, manifest and config.
    const pins = structuredClone(lock);
    for (const image of Object.values(pins)) {
      image.index = digest(index);
      image.platforms['linux/arm64'] = { manifest: descriptor.digest, config: configId };
      image.platforms['linux/amd64'] = image.platforms['linux/arm64'];
    }
    writeFileSync(join(dir, 'tools/images.lock.json'), JSON.stringify(pins));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function run(
    args: string[],
    image = 'postgres',
    target = platform,
    script = join(dir, 'scripts/preload-images.sh'),
  ) {
    return spawnSync('bash', [script, '--image', image, '--platform', target, ...args], {
      encoding: 'utf8',
    });
  }
  function build(image = 'postgres', target = platform) {
    return run(['--source', source, '--output', archive], image, target);
  }
  function member(name: string) {
    return execFileSync('tar', ['-xOf', archive, name]);
  }

  it.each(['postgres', 'ryuk'] as const)(
    'builds and verifies %s with original config ID and ordered rootfs',
    (image) => {
      const result = build(image);
      expect(result.status, result.stderr).toBe(0);
      const entries = JSON.parse(member('manifest.json').toString());
      expect(entries).toEqual([
        {
          Config: configName,
          RepoTags: [image === 'postgres' ? lock.postgres.tag : lock.ryuk.tag],
          Layers: layerNames,
        },
      ]);
      expect(member(configName)).toEqual(config);
      expect(digest(member(configName))).toBe(configId);
      expect(layerNames.map((name) => digest(member(name)))).toEqual(diffIds);
      const verified = run(['--verify-archive', archive], image);
      expect(verified.status, verified.stderr).toBe(0);
      expect(verified.stdout).toContain(configId);
    },
  );

  it.each([
    ['index', 'index.json'],
    ['manifest', blob(descriptor.digest)],
    ['config', blob(configId)],
    ['layer', blob(manifest.layers[1].digest)],
  ])('rejects corrupted %s bytes before publishing', (kind, file) => {
    const path = join(source, file!);
    const bytes = readFileSync(path);
    bytes[0] = bytes[0]! ^ 1;
    writeFileSync(path, bytes);
    const result = build();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(kind + ' digest mismatch');
    expect(existsSync(archive)).toBe(false);
  });

  it('refuses an index descriptor for the wrong platform', () => {
    const result = build('postgres', 'linux/amd64');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('platform mismatch');
    expect(existsSync(archive)).toBe(false);
  });

  it('enforces the real project pins and fixed image selectors', () => {
    expect(Object.keys(lock).sort()).toEqual(['postgres', 'ryuk']);
    expect(lock.postgres.tag + '@' + lock.postgres.index).toBe(project.official.postgres);
    expect(lock.ryuk.tag).toBe('testcontainers/ryuk:0.14.0');
    const args = ['--source', source, '--output', archive];
    const real = run(args, 'postgres', platform, 'scripts/preload-images.sh');
    expect(real.status).toBe(1);
    expect(real.stderr).toContain('index digest mismatch');
    for (const image of [
      'registry.invalid/postgres:16',
      'https://registry.invalid/',
      'postgres:16',
    ]) {
      const result = run(args, image);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('unsupported image');
    }
    expect(existsSync(archive)).toBe(false);
  });

  it.each(['missing layer', 'corrupt layer', 'corrupt config', 'unexpected tag'])(
    'rejects archive with %s',
    (damage) => {
      writeFileSync(join(dir, configName), damage === 'corrupt config' ? '{}' : config);
      for (const [i, layer] of manifest.layers.entries()) {
        const stored = readFileSync(join(fixture, blob(layer.digest)));
        const bytes = layer.mediaType.endsWith('+gzip') ? gunzipSync(stored) : stored;
        writeFileSync(
          join(dir, i + '.tar'),
          i === 1 && damage === 'corrupt layer' ? 'broken' : bytes,
        );
      }
      const repoTag = damage === 'unexpected tag' ? 'bad:tag' : lock.postgres.tag;
      writeFileSync(
        join(dir, 'manifest.json'),
        JSON.stringify([{ Config: configName, RepoTags: [repoTag], Layers: layerNames }]),
      );
      const names = damage === 'missing layer' ? ['0.tar'] : layerNames;
      execFileSync('tar', ['-cf', archive, '-C', dir, 'manifest.json', configName, ...names]);
      const result = run(['--verify-archive', archive]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        damage === 'missing layer'
          ? 'archive entries'
          : damage === 'unexpected tag'
            ? 'archive manifest'
            : damage === 'corrupt layer'
              ? 'diff ID mismatch'
              : 'config digest mismatch',
      );
    },
  );
  it('accepts the Docker manifest list used by Ryuk with OCI Linux children', () => {
    const list = JSON.parse(index.toString());
    list.mediaType = 'application/vnd.docker.distribution.manifest.list.v2+json';
    list.manifests.unshift({ ...descriptor, platform: { os: 'windows', architecture: 'amd64' } });
    const bytes = Buffer.from(JSON.stringify(list));
    writeFileSync(join(source, 'index.json'), bytes);
    const lockPath = join(dir, 'tools/images.lock.json');
    const pins = JSON.parse(readFileSync(lockPath, 'utf8'));
    pins.ryuk.index = digest(bytes);
    writeFileSync(lockPath, JSON.stringify(pins));
    const built = build('ryuk');
    expect(built.status, built.stderr).toBe(0);
    expect(digest(member(configName))).toBe(configId);
  });
});
