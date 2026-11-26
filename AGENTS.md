# Repository rules for agents and contributors

Scope: whole repository. Keyloop Scenario A service scheduler (Node 22.22.3, Fastify 5, PostgreSQL 16, strict TypeScript, ESM/NodeNext).

## Workflow

1. **Inherited-green preflight.** Before changing anything run `npm ci && npm run verify` on the exact base you start from and record the result. Do not stack work on a red base.
2. **Tests first (TDD).** For every acceptance criterion write the test or validator first and capture its real failing assertion, then implement, then capture the identical unchanged test green. Seed or tooling failures (no `package.json`, missing runner, Docker/network errors) are infrastructure, never a behavioral red.
3. **Red/green evidence per criterion.** Capture with `node tools/delivery/capture.mjs <output> -- <command>`; keep both captures under `docs/evidence/T<n>/`. The wrapper preserves the child's real exit status and output and redacts secrets and host paths.
4. **Owned files only.** Change only the files your task owns; ask the coordinator before touching anything else. No concurrent writers to one file.
5. **Never weaken, skip or delete tests** (no `.skip`, `.only`, loosened assertions, narrowed selections, deleted cases) to get green. Fix the production code. If a test is wrong, say so in your report instead of editing it silently.
6. **No empty selections.** A test selection that executes zero tests fails (`test/helpers/require-executed-reporter.mjs`).

## Commands

| Task                  | Command                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------ |
| Install exactly       | `npm ci`                                                                                         |
| Lint / format / types | `npm run lint`, `npm run format:check`, `npm run typecheck`                                      |
| Tests                 | `npm test` (unit + real PostgreSQL integration), `npm run test:unit`, `npm run test:integration` |
| Build / run           | `npm run build`, `npm start`, `make run`                                                         |
| Static contracts      | `npm run check:bootstrap`, `npm run check:boundaries`                                            |
| Security gates        | `npm run security` (Semgrep, npm audit, OSV, ESLint security: all blocking)                      |
| Everything            | `npm run verify`                                                                                 |

Use Node 22.22.3 (`.nvmrc`); the workstation default may differ. Use a process-local `PATH`, never global installs.

## Architecture rules

- Dependency direction is `adapters -> application -> domain`; `src/app.ts` composes. The domain imports no I/O, HTTP, `pg`, process or environment; the application owns ports and imports no concrete adapter. `npm run check:boundaries` verifies resolved imports.
- `buildApp()` never listens and never connects to PostgreSQL. `/healthz` never touches the database. `/readyz` uses its own max-1 pool and a 500 ms end-to-end deadline.
- Do not add placeholder business logic ahead of its task.

## Process and resource hygiene

- Stop only a PID or process group you spawned and verified; never `pkill`, `killall` or a loose process match.
- Remove Docker resources only by exact ID that carries this run's owner label (`scripts/lib/owned.mjs`); never by name or pattern, never `docker prune`, never an unlabelled or unrelated container.
- Never overlap two verification runs in one worktree; treat a run interrupted by sleep or a network error as invalid and rerun it from a fresh invocation.

## Security and data

- No secrets, tokens, real customer data or PII in the repository, logs, evidence or screenshots. Credentials in compose files and tests are artificial.
- The scanner suite blocks; `security/exceptions.json` is empty by default and a real entry needs a recorded Nho approval and an expiry of at most 14 days. Never invent an exception, lower a rule or add `eslint-disable`.
- CodeQL exists only in `.github/workflows/codeql.yml`, guarded to run for an explicitly public repository. Never run it locally, never enable a paid feature, never change repository visibility.

## Git and approvals

- Use the configured personal identity. **Never run `git config`** or change identity, remotes, hooks or global settings. Never force-push, merge or change GitHub settings.
- Conventional commit subjects, 1-2 non-empty lines in total, no `Co-Authored-By` or AI attribution trailer (`commitlint.config.cjs`).
- Scope, architecture changes, security exceptions and visibility decisions need coordinator and Nho approval; stop and ask rather than deciding silently.

Test and smoke setup (container or Compose startup plus SQL readiness) shares one 60 s budget (`scripts/lib/setup-budget.mjs`); do not add independent startup timeouts.

## Local diagnostic image mode (host only)

Where the local Docker daemon cannot pull the official PostgreSQL image, opt in explicitly with `KEYLOOP_LOCAL_IMAGE_MODE=alternate-pg16` **and** a process-local `TESTCONTAINERS_RYUK_DISABLED=true`. Every evidence header then reads "local alternate image, Ryuk off". This mode is refused in CI and never the default; hosted CI with the official digest image and default Ryuk is the authority.
