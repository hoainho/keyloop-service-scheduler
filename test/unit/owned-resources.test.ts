import { describe, expect, it } from 'vitest';
import {
  listOwned,
  removeOwned,
  sweepOwned,
  verifiedOwned,
  type DockerRun,
} from '../../scripts/lib/owned.mjs';

const LABEL = 'keyloop.test.owner';
const MINE = 'run-abc123';

interface Resource {
  kind: 'container' | 'volume' | 'network';
  id: string;
  labels: Record<string, string>;
}

/** Fake docker CLI over an in-memory resource list; records every call. */
function fakeDocker(resources: Resource[]): {
  run: DockerRun;
  calls: string[][];
  left: () => string[];
} {
  const calls: string[][] = [];
  const labelOf = (r: Resource): string => r.labels.owner ?? '';
  const kindOf = (args: string[]): Resource['kind'] =>
    args[0] === 'volume' ? 'volume' : args[0] === 'network' ? 'network' : 'container';
  const run: DockerRun = (args) => {
    calls.push(args);
    if (args[0] === 'inspect') {
      const r = resources.find((x) => x.id === args[3]);
      if (!r) throw new Error('No such object');
      return `${labelOf(r)}\n`;
    }
    if (args[0] === 'volume' && args[1] === 'inspect') {
      const r = resources.find((x) => x.kind === 'volume' && x.id === args[4]);
      if (!r) throw new Error('No such volume');
      return `${labelOf(r)}\n`;
    }
    if (args[0] === 'network' && args[1] === 'inspect') {
      const r = resources.find((x) => x.kind === 'network' && x.id === args[4]);
      if (!r) throw new Error('No such network');
      return `${labelOf(r)}\n`;
    }
    const filter = args.find((a) => a.startsWith('label='));
    if (filter && (args.includes('-aq') || args.includes('-q'))) {
      const kind = kindOf(args);
      const wanted = filter.slice('label='.length);
      return resources
        .filter((x) => x.kind === kind && `${LABEL}=${labelOf(x)}` === wanted)
        .map((x) => x.id)
        .join('\n');
    }
    const removing = args[args.length - 1] as string;
    const at = resources.findIndex((x) => x.id === removing);
    if (at >= 0) resources.splice(at, 1);
    return '';
  };
  return { run, calls, left: () => resources.map((r) => r.id) };
}

describe('guarded cleanup removes only exact-ID resources carrying this run label', () => {
  it('T0-OWN removes a container only when its label equals this run value', () => {
    const d = fakeDocker([
      { kind: 'container', id: 'aaaaaaaaaaaa', labels: { owner: MINE } },
      { kind: 'container', id: 'bbbbbbbbbbbb', labels: { owner: 'someone-else' } },
      { kind: 'container', id: 'cccccccccccc', labels: {} },
    ]);
    expect(
      removeOwned({ run: d.run, kind: 'container', id: 'aaaaaaaaaaaa', label: LABEL, value: MINE }),
    ).toBe('removed');
    expect(
      removeOwned({ run: d.run, kind: 'container', id: 'bbbbbbbbbbbb', label: LABEL, value: MINE }),
    ).toBe('skipped');
    expect(
      removeOwned({ run: d.run, kind: 'container', id: 'cccccccccccc', label: LABEL, value: MINE }),
    ).toBe('skipped');
    expect(d.left()).toEqual(['bbbbbbbbbbbb', 'cccccccccccc']);
  });

  it('T0-OWN never removes by name or pattern, on a missing label value or on an inspect failure', () => {
    const d = fakeDocker([{ kind: 'container', id: 'aaaaaaaaaaaa', labels: { owner: MINE } }]);
    for (const id of ['my-container', 'a*', '', 'AAAAAAAAAAAA', '../x', 'aaaa']) {
      expect(removeOwned({ run: d.run, kind: 'container', id, label: LABEL, value: MINE })).toBe(
        'skipped',
      );
    }
    expect(
      removeOwned({ run: d.run, kind: 'container', id: 'aaaaaaaaaaaa', label: LABEL, value: '' }),
    ).toBe('skipped');
    expect(
      removeOwned({ run: d.run, kind: 'container', id: 'dddddddddddd', label: LABEL, value: MINE }),
    ).toBe('skipped');
    expect(d.left()).toEqual(['aaaaaaaaaaaa']);
    expect(d.calls.some((c) => c.includes('prune'))).toBe(false);
  });

  it('T0-OWN volumes and networks are guarded the same way', () => {
    const d = fakeDocker([
      { kind: 'volume', id: 'vol_mine', labels: { owner: MINE } },
      { kind: 'volume', id: 'vol_other', labels: { owner: 'x' } },
      { kind: 'network', id: 'eeeeeeeeeeee', labels: { owner: MINE } },
      { kind: 'network', id: 'ffffffffffff', labels: {} },
    ]);
    expect(
      removeOwned({ run: d.run, kind: 'volume', id: 'vol_mine', label: LABEL, value: MINE }),
    ).toBe('removed');
    expect(
      removeOwned({ run: d.run, kind: 'volume', id: 'vol_other', label: LABEL, value: MINE }),
    ).toBe('skipped');
    expect(
      removeOwned({ run: d.run, kind: 'network', id: 'eeeeeeeeeeee', label: LABEL, value: MINE }),
    ).toBe('removed');
    expect(
      removeOwned({ run: d.run, kind: 'network', id: 'ffffffffffff', label: LABEL, value: MINE }),
    ).toBe('skipped');
    expect(d.left()).toEqual(['vol_other', 'ffffffffffff']);
  });

  it('T0-OWN a sweep lists by the exact label, removes containers then volumes then networks, reports leftovers', () => {
    const d = fakeDocker([
      { kind: 'container', id: '111111111111', labels: { owner: MINE } },
      { kind: 'container', id: '222222222222', labels: { owner: 'other' } },
      { kind: 'volume', id: 'vol_mine', labels: { owner: MINE } },
      { kind: 'network', id: '333333333333', labels: { owner: MINE } },
      { kind: 'network', id: '444444444444', labels: {} },
    ]);
    expect(listOwned({ run: d.run, kind: 'container', label: LABEL, value: MINE })).toEqual([
      '111111111111',
    ]);
    expect(sweepOwned({ run: d.run, label: LABEL, value: MINE })).toEqual({
      containers: 1,
      volumes: 1,
      networks: 1,
      skipped: 0,
      leftovers: 0,
    });
    expect(d.left()).toEqual(['222222222222', '444444444444']);
    const order = d.calls
      .filter((c) => c.includes('rm'))
      .map((c) => (c[0] === 'rm' ? 'container' : c[0]));
    expect(order).toEqual(['container', 'volume', 'network']);
  });

  it('T0-OWN an empty run value lists and sweeps nothing', () => {
    const d = fakeDocker([{ kind: 'container', id: '555555555555', labels: {} }]);
    expect(listOwned({ run: d.run, kind: 'container', label: LABEL, value: '' })).toEqual([]);
    expect(sweepOwned({ run: d.run, label: LABEL, value: '' }).containers).toBe(0);
    expect(d.left()).toEqual(['555555555555']);
  });

  it('T0-OWN verifiedOwned returns only listed IDs whose own inspected label equals this run value', () => {
    const d = fakeDocker([
      { kind: 'container', id: '111111111111', labels: { owner: MINE } },
      { kind: 'container', id: '222222222222', labels: { owner: 'other' } },
    ]);
    // a listing that wrongly includes a foreign ID must not make it a verified target
    const listing: DockerRun = (args) =>
      args.some((a) => a.startsWith('label=')) ? '111111111111\n222222222222\n' : d.run(args);
    expect(verifiedOwned({ run: listing, kind: 'container', label: LABEL, value: MINE })).toEqual([
      '111111111111',
    ]);
    expect(d.calls.some((c) => c.includes('rm'))).toBe(false);
  });
});
