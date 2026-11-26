export interface ShutdownStep {
  readonly name: string;
  readonly run: () => Promise<unknown>;
}

export interface ShutdownResult {
  readonly ok: boolean;
  /** Names of steps that failed, or the step that was still running at the deadline. */
  readonly failed: readonly string[];
  readonly timedOut: boolean;
}

export interface ShutdownOptions {
  readonly steps: readonly ShutdownStep[];
  readonly timeoutMs: number;
}

/**
 * Runs the steps in order (HTTP drain, then pools) under one overall deadline. A failing
 * step does not skip later steps; a step that never settles ends the run at the deadline
 * instead of hanging the process. Idempotent: repeated calls share the first run.
 */
export function createShutdown(options: ShutdownOptions): () => Promise<ShutdownResult> {
  let running: Promise<ShutdownResult> | undefined;

  const execute = async (progress: { current: string | undefined }): Promise<ShutdownResult> => {
    const failed: string[] = [];
    for (const step of options.steps) {
      progress.current = step.name;
      try {
        await step.run();
      } catch {
        failed.push(step.name);
      }
    }
    progress.current = undefined;
    return { ok: failed.length === 0, failed, timedOut: false };
  };

  return () => {
    running ??= new Promise<ShutdownResult>((resolve) => {
      const progress: { current: string | undefined } = { current: undefined };
      const timer = setTimeout(() => {
        resolve({ ok: false, failed: progress.current ? [progress.current] : [], timedOut: true });
      }, options.timeoutMs);
      void execute(progress).then((result) => {
        clearTimeout(timer);
        resolve(result);
      });
    });
    return running;
  };
}
