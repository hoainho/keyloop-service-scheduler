// Runs inside the helper's private staging directory. Blob names written to stdout
// are SHA-256 hex from the trusted lock or a digest-verified parent descriptor.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import lock from '../../tools/images.lock.json' with { type: 'json' };

const [operation, image, target] = process.argv.slice(2);
const oci = 'application/vnd.oci.image.';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function hex(digest) {
  check(typeof digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(digest), 'invalid digest');
  return digest.slice(7);
}

function verified(bytes, digest, kind) {
  check(
    createHash('sha256').update(bytes).digest('hex') === hex(digest),
    kind + ' digest mismatch',
  );
  return JSON.parse(bytes);
}

function selectManifest(imagePin, pin, arch) {
  const idx = verified(readFileSync('index.json'), imagePin.index, 'index');
  const supported = [
    oci + 'index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
  ];
  check(idx.schemaVersion === 2 && supported.includes(idx.mediaType), 'unsupported index');
  const matches = idx.manifests.filter(
    (d) =>
      d.platform?.os === 'linux' && d.platform.architecture === arch && d.digest === pin.manifest,
  );
  const [selected] = matches;
  check(
    matches.length === 1 && selected.mediaType === oci + 'manifest.v1+json',
    'platform mismatch',
  );
  check(Number.isSafeInteger(selected.size) && selected.size > 0, 'invalid platform manifest size');
  console.log(hex(pin.manifest), selected.size);
}

function readManifest(pin) {
  const manifest = verified(readFileSync('platform.json'), pin.manifest, 'manifest');
  check(
    manifest.schemaVersion === 2 && manifest.mediaType === oci + 'manifest.v1+json',
    'unsupported manifest',
  );
  check(
    manifest.config.digest === pin.config && manifest.config.mediaType === oci + 'config.v1+json',
    'config descriptor mismatch',
  );
  return manifest;
}

function main() {
  check(image === 'postgres' || image === 'ryuk', 'unsupported image');
  check(target === 'linux/amd64' || target === 'linux/arm64', 'unsupported platform');
  const imagePin = image === 'postgres' ? lock.postgres : lock.ryuk;
  const arch = target.slice(6);
  const pin =
    target === 'linux/amd64'
      ? imagePin.platforms['linux/amd64']
      : imagePin.platforms['linux/arm64'];
  const configName = hex(pin.config) + '.json';
  if (operation === 'coordinates') {
    console.log(
      image === 'postgres' ? 'library/postgres' : 'testcontainers/ryuk',
      'sha256:' + hex(imagePin.index),
    );
    return;
  }
  if (operation === 'downloads') {
    const manifest = readManifest(pin);
    for (const descriptor of [manifest.config, ...manifest.layers]) {
      check(Number.isSafeInteger(descriptor.size) && descriptor.size > 0, 'invalid blob size');
      console.log(hex(descriptor.digest), descriptor.size);
    }
    return;
  }
  if (operation === 'config-name') return console.log(configName);
  if (operation === 'index') return selectManifest(imagePin, pin, arch);
  check(operation === 'build' || operation === 'archive', 'unknown metadata operation');
  const manifest = operation === 'build' ? readManifest(pin) : undefined;
  const bytes = readFileSync('config.json');
  const config = verified(bytes, pin.config, 'config');
  check(config.os === 'linux' && config.architecture === arch, 'config platform mismatch');
  const diffs = config.rootfs?.diff_ids;
  check(
    config.rootfs?.type === 'layers' && Array.isArray(diffs) && diffs.length > 0,
    'invalid rootfs',
  );
  const layers = diffs.map((_, i) => i + '.tar');
  const archiveManifest = [{ Config: configName, RepoTags: [imagePin.tag], Layers: layers }];
  if (operation === 'archive') {
    check(
      isDeepStrictEqual(JSON.parse(readFileSync('manifest.json')), archiveManifest),
      'archive manifest mismatch',
    );
  } else {
    check(
      bytes.length === manifest.config.size && diffs.length === manifest.layers.length,
      'manifest size or layer count mismatch',
    );
    writeFileSync('manifest.json', JSON.stringify(archiveManifest));
  }
  writeFileSync('members', ['manifest.json', configName, ...layers].join('\n') + '\n');
  for (const [i, diff] of diffs.entries()) {
    const row = [layers.at(i), hex(diff)];
    if (manifest) {
      const layer = manifest.layers.at(i);
      const format = layer.mediaType === oci + 'layer.v1.tar' ? 'tar' : 'gzip';
      check(
        format === 'tar' || layer.mediaType === oci + 'layer.v1.tar+gzip',
        'unsupported layer media type',
      );
      check(Number.isSafeInteger(layer.size) && layer.size >= 0, 'invalid layer size');
      row.push(hex(layer.digest), layer.size, format);
    }
    console.log(row.join(' '));
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
