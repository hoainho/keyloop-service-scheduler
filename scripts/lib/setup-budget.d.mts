export const SETUP_TOTAL_MS: number;
export interface SetupBudget {
  readonly totalMs: number;
  remaining(): number;
  elapsed(): number;
}
export function createSetupBudget(totalMs?: number, clock?: () => number): SetupBudget;
export function budgetFromEnv(env: Record<string, string | undefined>): number;
export function commandTimeout(budget: SetupBudget, capMs?: number): number;
export function sanitizeLog(text: string, secrets?: readonly string[]): string;
export function boundedSetup<H>(options: {
  budget: SetupBudget;
  start: (budget: SetupBudget) => Promise<H>;
  waitReady: (handle: H, limits: { totalMs: number }) => Promise<unknown>;
  diagnostics?: (handle: H | undefined) => Promise<string | undefined>;
  cleanup?: (handle: H | undefined) => Promise<void>;
  log?: (message: string) => void;
  secrets?: readonly string[];
}): Promise<H>;
