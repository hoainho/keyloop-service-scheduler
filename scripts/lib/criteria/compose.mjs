import { parse } from 'yaml';
import { targetBlock } from '../make.mjs';
import { json, text } from './util.mjs';

const DIGEST = /@sha256:[0-9a-f]{64}$/;

function resolveDefault(value) {
  return String(value).replace(/\$\{[A-Za-z_][A-Za-z0-9_]*:-([^}]*)\}/g, '$1');
}

/** T0-08: PostgreSQL 16 by digest, loopback-only publish, named volume, healthcheck, safe down. */
export function validate(root) {
  const errors = [];
  const raw = text(root, 'compose.yaml', errors);
  const pins = json(root, 'tools/images.json', errors);
  const make = text(root, 'Makefile', errors);
  if (raw !== null) {
    let doc;
    try {
      doc = parse(raw);
    } catch (error) {
      errors.push(`compose.yaml is not valid YAML: ${error.message}`);
    }
    const db = doc?.services?.db;
    if (!db) {
      errors.push('compose.yaml must define a `db` service');
    } else {
      const image = resolveDefault(db.image ?? '');
      if (!image.startsWith('postgres:16') || !image.includes('@')) {
        errors.push(`db image must be PostgreSQL 16 pinned by digest, found ${image || '(none)'}`);
      } else if (!DIGEST.test(image)) {
        errors.push('db image must be pinned by sha256 digest');
      }
      if (pins && image !== pins.official?.postgres) {
        errors.push('db image default must equal tools/images.json official.postgres');
      }
      const ports = db.ports ?? [];
      if (ports.length === 0) errors.push('db must publish a loopback port');
      for (const port of ports) {
        const spec = resolveDefault(
          typeof port === 'string'
            ? port
            : `${port.host_ip ?? ''}:${port.published}:${port.target}`,
        );
        if (!/^127\.0\.0\.1:[^:]*:5432$/.test(spec)) {
          errors.push(`db port ${spec} must bind 127.0.0.1 and target 5432 (no public bind)`);
        }
      }
      const volumes = db.volumes ?? [];
      const data = volumes.find(
        (v) => typeof v === 'string' && v.endsWith(':/var/lib/postgresql/data'),
      );
      if (!data) errors.push('db must mount a named volume at /var/lib/postgresql/data');
      else if (/^[./~]/.test(data))
        errors.push('db data volume must be a named volume, not a bind mount');
      else if (!doc.volumes || !(data.split(':')[0] in doc.volumes)) {
        errors.push('named data volume must be declared in top-level volumes');
      }
      const test = JSON.stringify(db.healthcheck?.test ?? '');
      if (!/pg_isready/.test(test)) errors.push('db healthcheck must use pg_isready');
      if (!db.environment?.POSTGRES_PASSWORD)
        errors.push('db needs an (artificial) POSTGRES_PASSWORD');
    }
  }
  if (make !== null) {
    const down = targetBlock(make, 'db-down');
    if (!down) errors.push('Makefile must define db-down');
    if (down && /(\s-v\b|--volumes)/.test(down.recipe.join('\n'))) {
      errors.push('db-down must preserve data (no -v/--volumes)');
    }
    if (down && down.header.includes('reset'))
      errors.push('reset must not be a default dependency');
  }
  return errors;
}

const IMAGE = 'postgres:16-alpine@sha256:' + 'a'.repeat(64);

export function good() {
  return {
    'tools/images.json': JSON.stringify({ official: { postgres: IMAGE } }),
    'compose.yaml': [
      'services:',
      '  db:',
      '    image: ${KEYLOOP_DB_IMAGE:-' + IMAGE + '}',
      '    environment:',
      '      POSTGRES_PASSWORD: keyloop',
      '    ports:',
      '      - "${KEYLOOP_DB_BIND:-127.0.0.1:55442}:5432"',
      '    volumes:',
      '      - db-data:/var/lib/postgresql/data',
      '    healthcheck:',
      '      test: ["CMD-SHELL", "pg_isready -U keyloop"]',
      'volumes:',
      '  db-data:',
    ].join('\n'),
    Makefile: 'db-down:\n\tdocker compose stop db\n',
  };
}

export const fixtures = {
  'wrong-pg-public-port': {
    expect: /PostgreSQL 16[\s\S]*must bind 127\.0\.0\.1/,
    mutate(files) {
      files['compose.yaml'] = files['compose.yaml']
        .replace('postgres:16-alpine', 'postgres:15-alpine')
        .replace('${KEYLOOP_DB_BIND:-127.0.0.1:55442}:5432', '5432:5432');
    },
  },
  'unpinned-digest': {
    expect: /pinned by (sha256 )?digest/,
    mutate(files) {
      files['compose.yaml'] = files['compose.yaml'].replace('@sha256:' + 'a'.repeat(64), '');
    },
  },
  'db-down-removes-volume': {
    expect: /preserve data/,
    mutate(files) {
      files['Makefile'] = 'db-down:\n\tdocker compose down -v\n';
    },
  },
  'bind-mount-data': {
    expect: /named volume/,
    mutate(files) {
      files['compose.yaml'] = files['compose.yaml'].replace('db-data:/var/lib', './data:/var/lib');
    },
  },
};
