import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';

const URL = 'postgres://app:s3cret-value@127.0.0.1:5432/db';

describe('configuration', () => {
  it('T0-07 applies loopback and port defaults and accepts PORT=0', () => {
    expect(loadConfig({ DATABASE_URL: URL })).toEqual({
      host: '127.0.0.1',
      port: 3000,
      databaseUrl: URL,
      logLevel: 'info',
    });
    expect(
      loadConfig({ DATABASE_URL: URL, PORT: '0', HOST: '0.0.0.0', LOG_LEVEL: 'debug' }),
    ).toMatchObject({ port: 0, host: '0.0.0.0', logLevel: 'debug' });
  });

  it('T0-07 rejects bad values without echoing the connection URL', () => {
    const bad: Array<Record<string, string>> = [
      {},
      { DATABASE_URL: 'not a url' },
      { DATABASE_URL: 'http://app:s3cret-value@h/db' },
      { DATABASE_URL: URL, PORT: '70000' },
      { DATABASE_URL: URL, PORT: '-1' },
      { DATABASE_URL: URL, PORT: '3000x' },
      { DATABASE_URL: URL, LOG_LEVEL: 'verbose' },
    ];
    for (const env of bad) {
      let message = '';
      try {
        loadConfig(env);
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain('s3cret-value');
    }
  });
});
