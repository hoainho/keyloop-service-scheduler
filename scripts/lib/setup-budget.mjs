// One bounded startup-and-readiness setup budget (60 s in total) shared by real PostgreSQL test
// setup, the server smoke and the Compose smoke. Teardown is separate and not counted.
export const SETUP_TOTAL_MS = 60_000;
const DIAGNOSTICS_LINES = 40;
const DIAGNOSTICS_CHARS = 4_000;
const SIDE_TASK_LIMIT_MS = 15_000;

export function createSetupBudget(totalMs = SETUP_TOTAL_MS, clock = Date.now) {
  const started = clock();
  return {
    totalMs,
    remaining: () => Math.max(0, totalMs - (clock() - started)),
    elapsed: () => clock() - started,
  };
}

/** The environment may only lower the budget (used by negative controls), never raise it. */
export function budgetFromEnv(env) {
  const value = Number(env.KEYLOOP_SETUP_BUDGET_MS);
  return Number.isInteger(value) && value > 0 ? Math.min(value, SETUP_TOTAL_MS) : SETUP_TOTAL_MS;
}

/** Command-level timeout: never above the cap or the remaining budget, never zero. */
export function commandTimeout(budget, capMs = SETUP_TOTAL_MS) {
  return Math.max(1, Math.min(capMs, budget.remaining()));
}

export function sanitizeLog(text, secrets = []) {
  // Bound the input first so the redaction patterns stay linear on hostile or huge output.
  let out = String(text).slice(-8_000);
  for (const secret of secrets) if (secret) out = out.split(secret).join('***');
  out = out.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*):[^\s/@]+@/gi, '$1:***@');
  out = out.replace(/(authorization:\s*(?:bearer|token)\s+)\S+/gi, '$1***');
  out = out.replace(/\b(token|key|secret|password)=\S+/gi, '$1=***');
  const tail = out.split('\n').slice(-DIAGNOSTICS_LINES).join('\n');
  return tail.length > DIAGNOSTICS_CHARS ? tail.slice(-DIAGNOSTICS_CHARS) : tail;
}

function withDeadline(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), Math.max(0, ms));
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * start -> waitReady under one budget. Startup receives the budget (so its own timeouts use
 * the remainder); SQL readiness gets only what startup left. On any failure: bounded sanitized
 * startup diagnostics are logged and owned resources are cleaned (also a handle that arrives
 * after the deadline), then the sanitized error is rethrown.
 */
export async function boundedSetup({
  budget,
  start,
  waitReady,
  diagnostics,
  cleanup,
  log = (message) => process.stderr.write(`${message}\n`),
  secrets = [],
}) {
  let handle;
  let started;
  try {
    started = Promise.resolve().then(() => start(budget));
    started.catch(() => undefined);
    handle = await withDeadline(
      started,
      budget.remaining(),
      'setup budget exhausted during startup',
    );
    if (budget.remaining() <= 0) throw new Error('setup budget exhausted before SQL readiness');
    await withDeadline(
      Promise.resolve().then(() => waitReady(handle, { totalMs: budget.remaining() })),
      budget.remaining(),
      'setup budget exhausted during SQL readiness',
    );
    return handle;
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error);
    if (budget.remaining() <= 0 && !message.includes('setup budget exhausted')) {
      message = `setup budget exhausted: ${message}`;
    }
    if (handle === undefined && started) {
      started.then((late) => cleanup?.(late)).catch(() => undefined);
    }
    try {
      const text = await withDeadline(
        Promise.resolve(diagnostics?.(handle)),
        SIDE_TASK_LIMIT_MS,
        'startup diagnostics timed out',
      );
      if (text) {
        log(
          `startup diagnostics (sanitized, last ${DIAGNOSTICS_LINES} lines):\n${sanitizeLog(text, secrets)}`,
        );
      }
    } catch {
      // diagnostics are best effort and must never mask the setup error
    }
    try {
      await withDeadline(
        Promise.resolve(cleanup?.(handle)),
        SIDE_TASK_LIMIT_MS,
        'cleanup timed out',
      );
    } catch {
      // cleanup failures are reported by the owner's teardown, never mask the setup error
    }
    throw new Error(sanitizeLog(message, secrets), { cause: error });
  }
}
