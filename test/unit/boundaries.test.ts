import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GOOD, VIOLATIONS, check } from '../../tools/delivery/boundaries.mjs';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function errorsFor(files: Record<string, string>): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'keyloop-boundary-test-'));
  made.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return check(dir) as string[];
}

const domainOnly = (source: string): Record<string, string> => ({
  ...GOOD,
  'src/domain/probe.ts': source,
});

describe('domain must stay independent of process and environment', () => {
  it('T0-11 rejects direct process.env (positive control)', () => {
    expect(errorsFor(domainOnly('export const zone = process.env.TZ;\n'))).toEqual([
      expect.stringMatching(/probe\.ts:1: domain must not touch process\/environment/),
    ]);
  });

  it('T0-11 rejects globalThis.process.env', () => {
    expect(errorsFor(domainOnly('export const zone = globalThis.process.env.TZ;\n'))).toEqual([
      expect.stringMatching(/probe\.ts:1: domain must not touch process\/environment/),
    ]);
  });

  it("T0-11 rejects computed process['env']", () => {
    expect(errorsFor(domainOnly("export const zone = process['env'].TZ;\n"))).toEqual([
      expect.stringMatching(/probe\.ts:1: domain must not touch process\/environment/),
    ]);
  });

  it('T0-11 rejects destructured process', () => {
    expect(
      errorsFor(domainOnly('const { env } = process;\nexport const zone = env.TZ;\n')),
    ).toEqual([expect.stringMatching(/probe\.ts:1: domain must not touch process\/environment/)]);
  });

  it('T0-11 keeps accepting healthy lookalikes and the valid layout', () => {
    expect(errorsFor(GOOD)).toEqual([]);
    expect(
      errorsFor(
        domainOnly(
          "// process.env in a comment\nexport const processor = 1;\nexport const o = { process: 1 }.process;\nexport const s = 'globalThis.process';\n",
        ),
      ),
    ).toEqual([]);
  });

  it('T0-F2 accepts a lexically bound name process: parameter, local, catch, destructured', () => {
    const sources = [
      'export const run = (process: (n: number) => number): number => process(1);\n',
      'export function run(process: number): number { return process + 1; }\n',
      'export const run = (): number => { const process = (n: number) => n; return process(2); };\n',
      'export const run = ({ process }: { process: number }): number => process;\n',
      'export const run = (): unknown => { try { return 1; } catch (process) { return process; } };\n',
      'export const run = (process: number): { process: number } => ({ process });\n',
    ];
    for (const source of sources) expect(errorsFor(domainOnly(source)), source).toEqual([]);
  });

  it('T0-F2 still rejects ambient use beside a shadowing function and all ambient bypasses', () => {
    const shadowed =
      'export const a = (process: number) => process;\nexport const b = process.env.TZ;\n';
    expect(errorsFor(domainOnly(shadowed))).toEqual([
      expect.stringMatching(/probe\.ts:2: domain must not touch process\/environment/),
    ]);
    const viaInner =
      'export const a = (process: number) => process;\nexport const b = () => globalThis.process;\n';
    expect(errorsFor(domainOnly(viaInner))).toEqual([
      expect.stringMatching(/probe\.ts:2: domain must not touch process\/environment/),
    ]);
  });

  it('T0-F2b treats TypeScript ambient declarations as nonbinding at runtime', () => {
    const ambient = [
      'declare const process: { env: Record<string, string> };\nexport const x = process.env.TZ;\n',
      'declare var process: { env: Record<string, string> };\nexport const x = process.env.TZ;\n',
      'declare function process(): void;\nexport const x = process();\n',
      'declare global {\n  var process: { env: Record<string, string> };\n}\nexport const x = process.env.TZ;\n',
      'declare namespace process {\n  const env: Record<string, string>;\n}\nexport const x = process.env.TZ;\n',
      'declare const globalThis: { process: unknown };\nexport const x = globalThis.process;\n',
    ];
    for (const source of ambient) {
      expect(errorsFor(domainOnly(source)), source).toEqual([
        expect.stringMatching(/probe\.ts:\d+: domain must not touch process\/environment/),
      ]);
    }
  });

  it('T0-F2b still accepts true runtime bindings beside an ambient declaration of another name', () => {
    expect(
      errorsFor(
        domainOnly(
          'declare const other: number;\nexport const run = (process: number): number => process + other;\n',
        ),
      ),
    ).toEqual([]);
  });

  it('T0-11 registers every bypass as a named self-test control', () => {
    for (const name of ['globalthis-process-env', 'computed-process-env', 'destructured-process']) {
      expect(Object.keys(VIOLATIONS)).toContain(name);
    }
  });
});
