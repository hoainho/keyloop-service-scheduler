// CWD is the acquisition run's private stage. Both archives pass the independent
// verifier and both current tags are inspected before the first daemon mutation.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import lock from '../../tools/images.lock.json' with { type: 'json' };

const platform = process.argv[2];
const verifier = fileURLToPath(new URL('../preload-images.sh', import.meta.url));
const bounded = { encoding: 'utf8', timeout: 120_000 };

function inspect(ref) {
  const result = spawnSync('docker', ['image', 'inspect', ref], bounded);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const missing = [
      'Error: No such image: ' + ref,
      'Error response from daemon: No such image: ' + ref,
    ];
    if (result.status === 1 && missing.includes(result.stderr.trim())) return null;
    throw new Error('docker image inspect ' + ref + ' failed: ' + result.stderr.trim());
  }
  const [image] = JSON.parse(result.stdout);
  return {
    id: image.Id,
    platform: image.Os + '/' + image.Architecture,
    rootfs: image.RootFS.Layers,
    repoDigests: image.RepoDigests ?? [],
  };
}

function guardTag(ref, expected) {
  const tagged = inspect(ref);
  if (tagged && tagged.id !== expected)
    throw new Error('conflicting tag ' + ref + ' already points to ' + tagged.id);
  return tagged;
}

function checkIdentity(ref, image, expected, diffIds) {
  if (
    !image ||
    image.id !== expected ||
    image.platform !== platform ||
    !isDeepStrictEqual(image.rootfs, diffIds)
  ) {
    throw new Error('loaded identity mismatch for ' + ref);
  }
}

function load() {
  if (!['linux/amd64', 'linux/arm64'].includes(platform)) throw new Error('unsupported platform');
  const daemon = execFileSync(
    'docker',
    ['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}'],
    bounded,
  ).trim();
  if (daemon !== platform) throw new Error('daemon platform mismatch: ' + daemon);
  const selections = Object.entries(lock).map(([image, pin]) => {
    const file = image + '.tar';
    const expected = (
      platform === 'linux/arm64' ? pin.platforms['linux/arm64'] : pin.platforms['linux/amd64']
    ).config;
    execFileSync(
      'bash',
      [verifier, '--verify-archive', file, '--image', image, '--platform', platform],
      { ...bounded, stdio: 'inherit' },
    );
    const config = JSON.parse(
      execFileSync('tar', ['-xOf', file, expected.slice(7) + '.json'], bounded),
    );
    const ref = pin.tag.split(':')[0] + '@' + pin.index;
    const before = { tag: guardTag(pin.tag, expected), digest: inspect(ref) };
    if (before.digest) checkIdentity(ref, before.digest, expected, config.rootfs.diff_ids);
    console.log('before load', pin.tag, JSON.stringify(before));
    return { file, tag: pin.tag, ref, expected, diffIds: config.rootfs.diff_ids, before };
  });

  const proof = [];
  for (const selection of selections) {
    const { file, tag, ref, expected, diffIds, before } = selection;
    guardTag(tag, expected);
    console.log('docker load -i ' + file);
    execFileSync('docker', ['load', '-i', file], { ...bounded, stdio: 'inherit' });
    const tagged = inspect(tag);
    checkIdentity(tag, tagged, expected, diffIds);
    console.log('verified tag', tag, JSON.stringify(tagged));
    const qualified = inspect(ref);
    if (qualified) checkIdentity(ref, qualified, expected, diffIds);
    console.log(
      qualified ? 'verified digest' : 'digest lookup absent',
      ref,
      JSON.stringify(qualified),
    );
    proof.push({ tag, ref, expected, before, after: { tag: tagged, digest: qualified } });
  }
  writeFileSync('proof.json', JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' });
}
// Used only by the submission SQL fixture, immediately before Testcontainers starts.
function startupImage() {
  if (!['linux/amd64', 'linux/arm64'].includes(platform)) throw new Error('unsupported platform');
  const proof = JSON.parse(readFileSync('proof.json', 'utf8'));
  let postgres = lock.postgres.tag + '@' + lock.postgres.index;
  for (const pin of Object.values(lock)) {
    const ref = pin.tag.split(':')[0] + '@' + pin.index;
    const expected =
      platform === 'linux/arm64'
        ? pin.platforms['linux/arm64'].config
        : pin.platforms['linux/amd64'].config;
    const rows = proof.filter(
      (row) => row.tag === pin.tag && row.ref === ref && row.expected === expected,
    );
    if (rows.length !== 1) throw new Error('missing or duplicate preload identity for ' + ref);
    const { tag, digest } = rows[0].after;
    if (!Array.isArray(tag.rootfs) || !tag.rootfs.length)
      throw new Error('missing ordered rootfs for ' + ref);
    checkIdentity(pin.tag, tag, expected, tag.rootfs);
    checkIdentity(pin.tag, inspect(pin.tag), expected, tag.rootfs);
    const current = inspect(ref);
    if (current || digest !== null) checkIdentity(ref, current, expected, tag.rootfs);
    if (pin === lock.postgres && !current) postgres = pin.tag;
  }
  console.log(postgres);
}

try {
  if (process.argv[3] === '--startup-image') startupImage();
  else load();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
