import { json, text } from './util.mjs';

export const PINNED_NODE = '22.22.3';
const EXACT = /^\d+\.\d+\.\d+$/;

/** T0-01: exact Node pin, strict TypeScript, reproducible (exact-pinned, locked) dependencies. */
export function validate(root, { checkProcess = true } = {}) {
  const errors = [];
  const nvmrc = text(root, '.nvmrc', errors);
  if (nvmrc !== null && nvmrc.trim() !== PINNED_NODE) {
    errors.push(`.nvmrc must be exactly ${PINNED_NODE}, found ${JSON.stringify(nvmrc.trim())}`);
  }
  const pkg = json(root, 'package.json', errors);
  if (pkg) {
    if (pkg.engines?.node !== PINNED_NODE) {
      errors.push(
        `package.json engines.node must be exactly ${PINNED_NODE}, found ${JSON.stringify(pkg.engines?.node)}`,
      );
    }
    if (pkg.type !== 'module') errors.push('package.json type must be "module" (ESM/NodeNext)');
    for (const [section, deps] of [
      ['dependencies', pkg.dependencies],
      ['devDependencies', pkg.devDependencies],
    ]) {
      for (const [name, range] of Object.entries(deps ?? {})) {
        if (!EXACT.test(range))
          errors.push(`${section}.${name} must be an exact version, found ${range}`);
      }
    }
    const scripts = new Map(Object.entries(pkg.scripts ?? {}));
    for (const script of ['typecheck', 'build', 'start']) {
      if (!scripts.get(script)) errors.push(`package.json scripts.${script} is missing`);
    }
    if (
      typeof pkg.scripts?.build === 'string' &&
      !pkg.scripts.build.includes('tsconfig.build.json')
    ) {
      errors.push('scripts.build must use tsconfig.build.json');
    }
    if (typeof pkg.scripts?.start === 'string' && !pkg.scripts.start.includes('dist/server.js')) {
      errors.push('scripts.start must run emitted dist/server.js');
    }
  }
  const npmrc = text(root, '.npmrc', errors);
  if (npmrc !== null && !/^engine-strict=true$/m.test(npmrc))
    errors.push('.npmrc must set engine-strict=true');
  const tsconfig = json(root, 'tsconfig.json', errors);
  if (tsconfig) {
    const o = tsconfig.compilerOptions ?? {};
    if (o.strict !== true) errors.push('tsconfig.json compilerOptions.strict must be true');
    if (o.module !== 'NodeNext' || o.moduleResolution !== 'NodeNext') {
      errors.push('tsconfig.json must use module/moduleResolution NodeNext');
    }
  }
  const build = json(root, 'tsconfig.build.json', errors);
  if (build && (build.compilerOptions?.noEmit !== false || !build.compilerOptions?.outDir)) {
    errors.push('tsconfig.build.json must emit (noEmit false) to an outDir');
  }
  const lock = json(root, 'package-lock.json', errors);
  if (lock && !(lock.lockfileVersion >= 3))
    errors.push('package-lock.json lockfileVersion must be >= 3');
  if (checkProcess && process.version !== `v${PINNED_NODE}`) {
    errors.push(`running Node ${process.version}, expected v${PINNED_NODE}`);
  }
  return errors;
}

export function good() {
  return {
    '.nvmrc': `${PINNED_NODE}\n`,
    '.npmrc': 'engine-strict=true\n',
    'package.json': JSON.stringify({
      type: 'module',
      engines: { node: PINNED_NODE },
      scripts: {
        typecheck: 'tsc --noEmit',
        build: 'tsc -p tsconfig.build.json',
        start: 'node dist/server.js',
      },
      dependencies: { fastify: '5.12.8' },
    }),
    'package-lock.json': JSON.stringify({ lockfileVersion: 3 }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { strict: true, module: 'NodeNext', moduleResolution: 'NodeNext' },
    }),
    'tsconfig.build.json': JSON.stringify({ compilerOptions: { noEmit: false, outDir: 'dist' } }),
  };
}

export const fixtures = {
  'wrong-node-nonstrict': {
    expect: /\.nvmrc must be exactly[\s\S]*strict must be true/,
    mutate(files) {
      files['.nvmrc'] = '20.11.0\n';
      const pkg = JSON.parse(files['package.json']);
      pkg.engines.node = '>=20';
      files['package.json'] = JSON.stringify(pkg);
      files['tsconfig.json'] = JSON.stringify({
        compilerOptions: { strict: false, module: 'NodeNext', moduleResolution: 'NodeNext' },
      });
    },
  },
  'floating-dependency': {
    expect: /must be an exact version/,
    mutate(files) {
      const pkg = JSON.parse(files['package.json']);
      pkg.dependencies.fastify = '^5.0.0';
      files['package.json'] = JSON.stringify(pkg);
    },
  },
};
