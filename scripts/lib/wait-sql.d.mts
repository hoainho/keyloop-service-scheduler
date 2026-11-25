export interface SqlReady {
  readonly attempts: number;
  readonly elapsedMs: number;
  readonly result: { value: number; version: string };
}
export function waitForSql(
  url: string,
  options?: { totalMs?: number; attemptMs?: number; backoffMs?: number },
): Promise<SqlReady>;
