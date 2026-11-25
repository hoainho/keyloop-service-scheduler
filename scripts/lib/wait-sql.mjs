import pg from 'pg';

/**
 * Bounded readiness: repeated real TCP `SELECT 1` against the final endpoint. 60 s total,
 * each attempt bounded to 500 ms, 100 ms backoff. Open ports, `pg_isready` or one log line
 * are not enough: PostgreSQL's init phase answers ports before the final server is up.
 */
export async function waitForSql(url, options = {}) {
  const totalMs = options.totalMs ?? 60_000;
  const attemptMs = options.attemptMs ?? 500;
  const backoffMs = options.backoffMs ?? 100;
  const started = Date.now();
  let attempts = 0;
  let lastError = 'no attempt made';
  while (Date.now() - started < totalMs) {
    attempts += 1;
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: attemptMs,
      application_name: 'keyloop-test-ready-probe',
    });
    client.on('error', () => undefined);
    let timer;
    try {
      const attempt = (async () => {
        await client.connect();
        const res = await client.query('SELECT 1 AS value, version() AS version');
        return res.rows[0];
      })();
      attempt.catch(() => undefined);
      const row = await Promise.race([
        attempt,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('attempt exceeded 500 ms')), attemptMs);
        }),
      ]);
      if (row?.value === 1) return { attempts, elapsedMs: Date.now() - started, result: row };
    } catch (error) {
      lastError = error instanceof Error ? (error.message.split('@')[0] ?? 'error') : 'error';
    } finally {
      if (timer) clearTimeout(timer);
      client.connection.stream.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
  }
  throw new Error(
    `database not SQL-ready within ${totalMs} ms after ${attempts} attempts: ${lastError}`,
  );
}
