import { describe, expect, it } from 'vitest';
import { ALTERNATE_HEADER, describeImageMode, resolveImage } from '../helpers/images.js';

describe('image mode selection (decision 2)', () => {
  it('T0-IMG default is the official digest with Ryuk enabled', () => {
    const r = resolveImage({});
    expect(r.mode).toBe('official');
    expect(r.image).toMatch(/^postgres:16-alpine@sha256:[0-9a-f]{64}$/);
    expect(r.ryukDisabled).toBe(false);
    expect(describeImageMode({})).not.toContain(ALTERNATE_HEADER);
  });

  it('T0-IMG disabling Ryuk without the alternate opt-in is refused', () => {
    expect(() => resolveImage({ TESTCONTAINERS_RYUK_DISABLED: 'true' })).toThrow(/only allowed/);
  });

  it('T0-IMG alternate requires explicit Ryuk disable, refuses CI, prints the header', () => {
    expect(() => resolveImage({ KEYLOOP_LOCAL_IMAGE_MODE: 'alternate-pg16' })).toThrow(/explicit/);
    const env = {
      KEYLOOP_LOCAL_IMAGE_MODE: 'alternate-pg16',
      TESTCONTAINERS_RYUK_DISABLED: 'true',
    };
    expect(() => resolveImage({ ...env, GITHUB_ACTIONS: 'true' })).toThrow(/CI/);
    expect(() => resolveImage({ ...env, CI: 'true' })).toThrow(/CI/);
    expect(resolveImage(env).image).toMatch(/^pgvector\/pgvector@sha256:7b822b0a/);
    expect(describeImageMode(env)).toContain(ALTERNATE_HEADER);
    expect(() => resolveImage({ KEYLOOP_LOCAL_IMAGE_MODE: 'other' })).toThrow(/unsupported/);
  });
});
