import { expect, it } from 'vitest';
import lock from '../../tools/images.lock.json' with { type: 'json' };
import { resolveImage } from '../helpers/images.js';
import { dockerSync, OWNER_LABEL, RUN_ID, startDatabaseWithProxy } from '../helpers/pg-fixture.js';

const mode = resolveImage(process.env).mode;
const title =
  mode === 'official'
    ? 'T0-19 official PostgreSQL 16 executes SQL with default Ryuk and releases the owned fixture'
    : 'alternate-image diagnostic executes SQL and releases the owned fixture';

it(
  title,
  async () => {
    const { db, proxy, ready } = await startDatabaseWithProxy({
      verifiedPreload: process.env.KEYLOOP_T9_VERIFIED_PRELOAD === '1',
    });
    const field = (id: string, format: string) =>
      dockerSync(['container', 'inspect', '--format', format, id]);
    let volumes: string[];
    try {
      expect(field(db.id, '{{index .Config.Labels "keyloop.test.owner"}}')).toBe(RUN_ID);
      volumes = field(
        db.id,
        '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}',
      )
        .split('\n')
        .filter(Boolean);
      expect(ready.result.value).toBe(1);
      expect(ready.result.version).toMatch(/^PostgreSQL 16\./);
      console.log(
        'owned SQL fixture',
        db.id,
        OWNER_LABEL + '=' + RUN_ID,
        JSON.stringify(ready.result),
        'volumes',
        volumes,
      );
      if (mode === 'official') {
        const platform = dockerSync(['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}']);
        if (platform !== 'linux/arm64' && platform !== 'linux/amd64')
          throw new Error('unsupported platform ' + platform);
        const pinsFor = (image: typeof lock.postgres) =>
          platform === 'linux/arm64'
            ? image.platforms['linux/arm64']
            : image.platforms['linux/amd64'];
        const pgImage = field(db.id, '{{.Image}}');
        expect(pgImage).toBe(pinsFor(lock.postgres).config);
        const sessionLabel = 'org.testcontainers.session-id';
        const session = field(db.id, '{{index .Config.Labels "org.testcontainers.session-id"}}');
        expect(session).toMatch(/^[0-9a-f]{12}$/);
        const ryuk = dockerSync([
          'ps',
          '--no-trunc',
          '-q',
          '--filter',
          'label=' + sessionLabel + '=' + session,
          '--filter',
          'label=org.testcontainers.ryuk=true',
        ]);
        expect(ryuk).toMatch(/^[0-9a-f]{64}$/);
        const ryukImage = field(ryuk, '{{.Image}}');
        expect(ryukImage).toBe(pinsFor(lock.ryuk).config);
        expect(field(ryuk, '{{.Config.Image}}')).toBe(lock.ryuk.tag);
        console.log(
          'official fixture',
          platform,
          'postgres',
          pgImage,
          'running default Ryuk',
          ryuk,
          ryukImage,
          sessionLabel + '=' + session,
        );
      }
    } finally {
      try {
        await proxy.close();
      } finally {
        await db.dispose();
      }
    }
    expect(dockerSync(['ps', '-aq', '--no-trunc', '--filter', 'id=' + db.id])).toBe('');
    for (const volume of volumes) {
      expect(
        dockerSync(['volume', 'ls', '-q', '--filter', 'name=' + volume]).split('\n'),
      ).not.toContain(volume);
    }
    console.log(
      'owned cleanup verified',
      db.id,
      'and',
      volumes.length,
      'attached volume(s) absent',
    );
  },
  90_000,
);
