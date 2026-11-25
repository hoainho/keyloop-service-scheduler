import { readFileSync } from 'node:fs';

const pins = JSON.parse(readFileSync(new URL('../../tools/images.json', import.meta.url), 'utf8'));

export const ALTERNATE_HEADER = 'local alternate image, Ryuk off';
export const OFFICIAL_HEADER = 'official image, default Ryuk';

/**
 * Select the PostgreSQL image for local/CI runs. Default is the official digest with
 * Ryuk enabled. The alternate image is a host-only diagnostic that must be requested
 * explicitly and can never be combined with CI.
 */
export function resolveImage(env) {
  const mode = env.KEYLOOP_LOCAL_IMAGE_MODE ?? '';
  const ryukOff = env.TESTCONTAINERS_RYUK_DISABLED === 'true';
  const inCi = Boolean(env.CI) || Boolean(env.GITHUB_ACTIONS);
  if (mode === '') {
    if (env.TESTCONTAINERS_RYUK_DISABLED !== undefined && env.TESTCONTAINERS_RYUK_DISABLED !== '') {
      throw new Error(
        'TESTCONTAINERS_RYUK_DISABLED is only allowed with KEYLOOP_LOCAL_IMAGE_MODE=alternate-pg16',
      );
    }
    return { mode: 'official', image: pins.official.postgres, ryukDisabled: false };
  }
  if (mode !== 'alternate-pg16') {
    throw new Error(`unsupported KEYLOOP_LOCAL_IMAGE_MODE: ${JSON.stringify(mode)}`);
  }
  if (inCi)
    throw new Error('KEYLOOP_LOCAL_IMAGE_MODE=alternate-pg16 is host-only and refused in CI');
  if (!ryukOff) {
    throw new Error(
      'alternate-pg16 requires an explicit process-local TESTCONTAINERS_RYUK_DISABLED=true',
    );
  }
  return { mode: 'alternate-pg16', image: pins.alternate.postgres, ryukDisabled: true };
}

export function describeImageMode(env) {
  const r = resolveImage(env);
  return r.mode === 'official'
    ? `image mode: ${OFFICIAL_HEADER} (${r.image})`
    : `image mode: ${ALTERNATE_HEADER} (${r.image}, PostgreSQL 16.15 host-only diagnostic)`;
}
