# mutation-check result (unit-only scope, repaired tool)

- Code under test: `da17e53de37ed05d78da09fc12c4504db1e692cc` (clean clone, `npm ci`), base `34be3edcf7c43738d84231f7f21223a6f288e0d2`, threshold 0.6.
- Tool: `bin/mutation-check` from the repaired branch `hoainho/mutation-ts-fix` at `1bebb17` (Nho #59), StrykerJS 9.6.1. A first attempt with the unrepaired checkout (`hoainho/health`) exited 3 with `ERR_MODULE_NOT_FOUND` for `typescript` from the Stryker cache: tooling failure, no score, discarded.
- Scope identical to the `0f84490` run: the seven `src/` files (`health.ts`, `postgres.ts`, `app.ts`, `readiness.ts`, `config.ts`, `lifecycle.ts`, `server.ts`), whole new files, test command `env -u CI -u GITHUB_ACTIONS npm run test:unit --silent`. No narrowed paths or tests; `src/` is byte-identical to `0f84490`.
- **Red (0f84490, existing unit suite): score 0.5166, exit 2, 109 killed, 102 survived.**
- **Green (this head): score 0.7488, exit 0 (`pass`), 158 killed (22 by timeout), 53 survived, 0 without coverage.** Tool-reported duration 1086.0 s. Raw report: [MUT-mutation-check.json](MUT-mutation-check.json).

| File | Survivors | Lines |
| --- | ---: | --- |
| src/adapters/http/health.ts | 1 | 16 |
| src/adapters/postgres.ts | 5 | 87, 88, 97 |
| src/lifecycle.ts | 1 | 42 |
| src/server.ts | 46 | 12, 13, 16, 18, 20, 21, 22, 26, 27, 29, 30, 31, 36, 38, 39, 40, 43, 44, 45, 46, 47, 55, 56, 58, 60, 61, 64, 65 |

Survivor analysis:

- `src/config.ts` and `src/app.ts`: no survivors (were 14 and 11).
- `src/server.ts` (46): process entry point (`main()` side effects, signal handlers, JSON log events). It is exercised through the real executable in `test/integration/lifecycle.test.ts` and `scripts/smoke-t0.mjs`, not by the unit-only scope; no unit seam exists without restructuring the entry point.
- `src/adapters/postgres.ts` (5): lines 87, 88, 97 are overlapping defensive guards (`released`, `settled`): each single mutation is behaviorally equivalent. The rest of the former 24 are killed.
- `src/adapters/http/health.ts` (1, line 16: emptying the `catch` leaves `ready` undefined, still falsy, so the response is the same 503) and `src/lifecycle.ts` (1, line 42 `{ current: undefined }` to `{}`): equivalent mutants at runtime.
