// Guarded cleanup for Keyloop-created Docker resources. A resource is removed only when it is
// named by an exact ID that we listed or recorded AND its own label carries this run's value.
// No name or pattern matching, no prune, no unlabelled resource is ever touched.
const ID = /^[0-9a-f]{12,64}$/;
const VOLUME_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;

const SPEC = {
  container: {
    list: (filter) => ['ps', '-aq', '--filter', filter],
    inspect: (format, id) => ['inspect', '-f', format, id],
    format: (label) => `{{index .Config.Labels "${label}"}}`,
    remove: (id) => ['rm', '-f', '-v', id],
    valid: (id) => ID.test(id),
  },
  volume: {
    list: (filter) => ['volume', 'ls', '-q', '--filter', filter],
    inspect: (format, id) => ['volume', 'inspect', '-f', format, id],
    format: (label) => `{{index .Labels "${label}"}}`,
    remove: (id) => ['volume', 'rm', id],
    valid: (id) => VOLUME_NAME.test(id),
  },
  network: {
    list: (filter) => ['network', 'ls', '-q', '--filter', filter],
    inspect: (format, id) => ['network', 'inspect', '-f', format, id],
    format: (label) => `{{index .Labels "${label}"}}`,
    remove: (id) => ['network', 'rm', id],
    valid: (id) => ID.test(id),
  },
};
const KINDS = ['container', 'volume', 'network'];

const specOf = (kind) => SPEC[KINDS.includes(kind) ? kind : 'container'];

export function listOwned({ run, kind, label, value }) {
  if (!value) return [];
  const spec = specOf(kind);
  return run(spec.list(`label=${label}=${value}`))
    .split('\n')
    .map((line) => line.trim())
    .filter((id) => id !== '' && spec.valid(id));
}

/** Listed IDs re-inspected one by one: only those whose own label equals this run value remain. */
export function verifiedOwned({ run, kind, label, value }) {
  const spec = specOf(kind);
  return listOwned({ run, kind, label, value }).filter((id) => {
    try {
      return run(spec.inspect(spec.format(label), id)).trim() === value;
    } catch {
      return false;
    }
  });
}

export function removeOwned({ run, kind, id, label, value }) {
  const spec = specOf(kind);
  if (!value || typeof id !== 'string' || !spec.valid(id)) return 'skipped';
  let actual;
  try {
    actual = run(spec.inspect(spec.format(label), id)).trim();
  } catch {
    return 'skipped';
  }
  if (actual !== value) return 'skipped';
  try {
    run(spec.remove(id));
  } catch {
    return 'skipped';
  }
  return 'removed';
}

/** Containers first, then volumes, then networks; re-lists to report anything still left. */
export function sweepOwned({ run, label, value }) {
  const removed = new Map(KINDS.map((kind) => [kind, 0]));
  let skipped = 0;
  let leftovers = 0;
  for (const kind of KINDS) {
    for (const id of listOwned({ run, kind, label, value })) {
      if (removeOwned({ run, kind, id, label, value }) === 'removed')
        removed.set(kind, (removed.get(kind) ?? 0) + 1);
      else skipped += 1;
    }
  }
  for (const kind of KINDS) leftovers += listOwned({ run, kind, label, value }).length;
  return {
    containers: removed.get('container'),
    volumes: removed.get('volume'),
    networks: removed.get('network'),
    skipped,
    leftovers,
  };
}
