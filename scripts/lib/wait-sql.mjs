import pg from 'pg';

/**
 * Bounded readiness: repeated real TCP `SELECT 1` against the final endpoint. 60 s total as one
 * absolute deadline, each attempt bounded to 500 ms, 100 ms backoff, and every attempt and
 * backoff is further capped by the time that actually remains, so nothing outlives the deadline. Open ports, `pg_isready` or one log line
 * are not enough: PostgreSQL's init phase answers ports before the final server is up.
 */
export async function waitForSql(url, options = {}) {
  const totalMs = options.totalMs ?? 60_000;
  const attemptMs = options.attemptMs ?? 500;
  const backoffMs = options.backoffMs ?? 100;
  const started = Date.now();
  const deadline = started + totalMs;
  const remaining = () => deadline - Date.now();
  let attempts = 0;
  let lastError = 'no attempt made';
  while (remaining() > 0) {
    attempts += 1;
    const budgetMs = Math.max(1, Math.min(attemptMs, remaining()));
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: budgetMs,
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
          timer = setTimeout(() => reject(new Error(`attempt exceeded ${budgetMs} ms`)), budgetMs);
        }),
      ]);
      if (row?.value === 1) return { attempts, elapsedMs: Date.now() - started, result: row };
    } catch (error) {
      lastError = error instanceof Error ? (error.message.split('@')[0] ?? 'error') : 'error';
    } finally {
      if (timer) clearTimeout(timer);
      // Destroy the in-flight socket so nothing keeps running past this attempt or the deadline.
      client.connection.stream.destroy();
    }
    const pause = Math.min(backoffMs, remaining());
    if (pause <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  throw new Error(
    `database not SQL-ready within ${totalMs} ms after ${attempts} attempts: ${lastError}`,
  );
}
