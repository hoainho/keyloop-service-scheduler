import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const RULE = 'security/detect-non-literal-fs-filename';
const SNIPPET =
  "import { readFileSync } from 'node:fs';\nexport const read = (p) => readFileSync(p, 'utf8');\n";
const CONFIGS = [
  ['lint (eslint.config.mjs)', undefined],
  ['security gate', 'tools/delivery/security/eslint.security.config.mjs'],
] as const;

async function fired(config: string | undefined, filePath: string): Promise<boolean> {
  const eslint = new ESLint({
    cwd: process.cwd(),
    ...(config ? { overrideConfigFile: config } : {}),
  });
  const [result] = await eslint.lintText(SNIPPET, { filePath });
  return (result?.messages ?? []).some((m) => m.ruleId === RULE);
}

describe('filesystem rule scope (Nho #42 2026-11-25)', () => {
  for (const [label, config] of CONFIGS) {
    it(`T0-F3 ${label}: src/** negative control - the rule still fires, without exception`, async () => {
      expect(await fired(config, 'src/negative-control.ts')).toBe(true);
      expect(await fired(config, 'src/adapters/deep/negative-control.ts')).toBe(true);
      expect(await fired(config, 'src/domain/negative-control.ts')).toBe(true);
    });

    it(`T0-F3 ${label}: only test/** and tools/delivery/** are exempt, no scripts/** blanket`, async () => {
      expect(await fired(config, 'test/unit/x.ts')).toBe(false);
      expect(await fired(config, 'test/helpers/y.ts')).toBe(false);
      expect(await fired(config, 'tools/delivery/z.mjs')).toBe(false);
      expect(await fired(config, 'tools/delivery/security/z.mjs')).toBe(false);
      expect(await fired(config, 'scripts/blanket.mjs')).toBe(true);
      expect(await fired(config, 'scripts/lib/blanket.mjs')).toBe(true);
      expect(await fired(config, 'tools/security/not-exempt.mjs')).toBe(true);
      expect(await fired(config, 'vitest.config.ts')).toBe(true);
    });
  }

  it('T0-F3 the approved globs are listed in the manifest at tools/security/eslint-rules.json', () => {
    const manifest = JSON.parse(readFileSync('tools/security/eslint-rules.json', 'utf8')) as {
      rules: Record<string, string>;
      exemptions: Array<{ rule: string; files: string[]; reason: string; approval: string }>;
    };
    expect(Object.entries(manifest.rules).find(([name]) => name === RULE)?.[1]).toBe('error');
    expect(manifest.exemptions).toHaveLength(1);
    const exemption = manifest.exemptions.at(0);
    expect(exemption?.rule).toBe(RULE);
    expect(exemption?.files).toEqual(['test/**', 'tools/delivery/**']);
    expect(exemption?.approval).toBe('Approved by Nho #42 2026-11-25');
    expect(exemption?.reason).toMatch(/repo-owned constants|local CLI arguments/i);
    expect(exemption?.reason).toMatch(/no network input/i);
  });
});
