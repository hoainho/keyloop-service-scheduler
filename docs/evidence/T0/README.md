# T0 evidence index

Scaffold, health, readiness and CI. Approved architecture: commit `746e1e3dfe74b89bfd11414c97fd35739145ee57` (design history, never runtime evidence). Seed: `34be3edcf7c43738d84231f7f21223a6f288e0d2` (empty). Implementation branch `keyloop/t0-bootstrap`, PR into `main`.

Every capture was produced by `node tools/delivery/capture.mjs <file> -- <command>` and starts with a provenance header (UTC time, redacted working directory, base and head SHA with worktree state, Node/npm/Docker versions, image mode, full command) and ends with the exact `exit status`. A red capture is a real nonzero exit caused by the named assertion; infrastructure failures are never counted as red. The hosted-run URLs and the exact-head conclusions are **not** in this tree (they would change the head); they are recorded in the pull request body.

Path note: captures taken before the relocation of delivery-only tooling show the earlier paths (`scripts/capture.mjs`, `scripts/check-bootstrap.mjs`, `scripts/security/`, `tools/security/`); the same tools now live under `tools/delivery/` and are invoked through the unchanged npm scripts. Historic captures are preserved as taken; `final-verify.txt` and the refreshed named controls were re-run after the move.

## How to read the image mode header

- `official image, default Ryuk`: the digest-pinned official `postgres:16-alpine` with default Testcontainers Ryuk. This is the only mode in CI and the authority for the official image.
- `local alternate image, Ryuk off`: **host-only diagnostic** (opt-in `KEYLOOP_LOCAL_IMAGE_MODE=alternate-pg16` plus an explicit process-local `TESTCONTAINERS_RYUK_DISABLED=true`). It uses the locally cached `pgvector/pgvector@sha256:7b822b0aac60967beb1ea5e576b8602c94c300a157d187f385ae3e0da199b90a` (PostgreSQL 16.15) because this workstation's Docker daemon cannot pull from Docker Hub through its own proxy ([official pull probe](local-official-pull-probe.txt), [default-mode probe](local-default-mode-probe.txt)). It is refused in CI, resources are removed by owned cleanup (container ids created by the run, plus a label sweep), and it proves only its stated provenance: local official-image acceptance is **not** claimed; the hosted run is.

Captures without that header line ran no container (static validators, unit tests).

## Criteria

| ID | Acceptance | Evidence |
| --- | --- | --- |
| T0-01 | Runtime pin and strict build | [red](T0-01-red.txt) [green](T0-01-green.txt) |
| T0-02 | Factory isolation | [red](T0-02-red.txt) [green](T0-02-green.txt) |
| T0-03 | DB-independent liveness | [red](T0-03-red.txt) [green](T0-03-green.txt) |
| T0-04 | DB-ready response (real PostgreSQL, no migrations) | [red](T0-04-red.txt) [green](T0-04-green.txt) |
| T0-05 | DB unavailable, sanitized, same-endpoint recovery and forced port rotation | [red](T0-05-red.txt) [green](T0-05-green.txt) |
| T0-06 | Bounded failure and recovery (fake-clock unit, stalled DB, saturation, leak checks) | [unit red](T0-06-unit-red.txt) [unit green](T0-06-unit-green.txt) [integration red](T0-06-integration-red.txt) [integration green](T0-06-integration-green.txt) |
| T0-07 | Lifecycle with the real executable | [red](T0-07-red.txt) [green](T0-07-green.txt) [smoke green](T0-07-smoke-green.txt) [shutdown unit green](T0-07-unit-green.txt) [shutdown mutation red](T0-07-unit-mutation-red.txt) |
| T0-08 | Compose, PostgreSQL 16, persistence | [red](T0-08-red.txt) [green](T0-08-green.txt) |
| T0-09 | Lint, format, Make aliases | [red](T0-09-red.txt) [green](T0-09-green.txt) |
| T0-10 | Capture wrapper, CI, docs, evidence | [capture red](T0-10-capture-red.txt) [capture green](T0-10-capture-green.txt) [delivery red](T0-10-red.txt) [unbounded job red](T0-10-red-unbounded-job.txt) [uncancelled red](T0-10-red-uncancelled.txt) [real-tree red](T0-10-red-real-tree.txt) [delivery green](T0-10-green.txt) |
| T0-11 | Layer boundaries | [red](T0-11-red.txt) [green](T0-11-green.txt) |
| T0-12 | Agent rules, README, ignores | [red](T0-12-red.txt) [narrative red](T0-12-red-ai-narrative.txt) [real-tree red](T0-12-red-real-tree.txt) [green](T0-12-green.txt) |
| T0-13 | Commitlint | [red](T0-13-red.txt) [trailer red](T0-13-red-trailer.txt) [green](T0-13-green.txt) |
| T0-14 | Semgrep OSS, SARIF artifact-only | [red](T0-14-red.txt) [static red](T0-14-red-static.txt) [green](T0-14-green.txt) |
| T0-15 | npm audit and exception policy | [red](T0-15-red.txt) [expired red](T0-15-red-expired.txt) [missing approval red](T0-15-red-missing-approval.txt) [real-tree red](T0-15-red-exceptions-real-tree.txt) [green](T0-15-green.txt) |
| T0-16 | OSV lockfile scan | [red](T0-16-red.txt) [green](T0-16-green.txt) |
| T0-17 | ESLint security | [red](T0-17-red.txt) [rules red](T0-17-red-rules.txt) [green](T0-17-green.txt) |
| T0-18 | Dormant CodeQL and approved decision | [red](T0-18-red.txt) [loose-null red](T0-18-red-loose-null.txt) [real-tree red](T0-18-red-real-tree.txt) [ADR red](T0-18-adr-red-real-tree.txt) [green](T0-18-green.txt) |
| T0-19 | Preload helper: explicit deferral to T9 | [handoff](preload-handoff.md) [red](T0-19-red.txt) [green](T0-19-green.txt) |

Final full gate: [final verify](final-verify.txt); scanner negative controls re-run through the relocated wrappers: [relocation controls](relocation-controls.txt). Normal entry points (`make run`, `make db-down` data preservation, `npm run dev`, `npm start` without configuration): [entry points](entry-points.txt) (`make run` there used the host-only image override `KEYLOOP_DB_IMAGE`, because the daemon cannot pull the official image).

## Corrective round (spec findings from the independent check)

Both findings were reproduced first against the unchanged code, then fixed. Red and green use the identical, unmodified spec files pinned here by SHA-256:

- `test/unit/setup-budget.test.ts` `92e21905e17ebda75f7967afb2b67c6a2d20828fd29160b5a2a9fd63078ae465`
- `test/integration/startup-budget.test.ts` `09629e441667f08fa97cea5e71472704f5269108ec4ccc2423bccc1293a20909`
- `test/unit/boundaries.test.ts` `636dcc25166c1804d2402ff3a07f07686246361de818f63732d2ba4425c34fb7`

| ID | Finding | Evidence |
| --- | --- | --- |
| C1 | One bounded 60 s startup-and-readiness setup budget (was independent 120 s startup + 60 s SQL + 180 s command budgets) for real PostgreSQL test setup, the server smoke and the Compose smoke; bounded sanitized startup-log diagnostics and owned-resource cleanup on failure | [unit red](C1-setup-budget-unit-red.txt) [unit green](C1-setup-budget-unit-green.txt) [integration red](C1-setup-budget-integration-red.txt) [integration green](C1-setup-budget-integration-green.txt) [Compose control](C1-setup-budget-compose-control.txt) |
| C2 | Domain environment independence: `globalThis.process.env`, `process['env']` and destructured `process` were accepted by the boundary checker | [red](C2-boundary-red.txt) [green](C2-boundary-green.txt) |

| F3 | ESLint effective scope: `security/detect-non-literal-fs-filename` was removed for all tooling without approval; Nho #42 2026-11-25 approved exactly `test/**` and `tools/delivery/**` (manifest `tools/security/eslint-rules.json`), `src/**` and `scripts/**` keep the rule; dynamic evidence/report write paths go through `tools/delivery/safe-path.mjs` | [red](F3-red.txt) [green](F3-green.txt) |

F3 spec files (SHA-256): `test/unit/safe-path.test.ts` `aff0a26d721682a83ee7b7273e8bb40a219a033eb883b9f21f76a30a1999db7d`, `test/unit/eslint-scope.test.ts` `f0f23ca61d07c77f8d26ad75101639671f8851cd72b25d082a7b34b97a1b744f`. Measured with the rule restored everywhere: 65 findings in 23 files (1 in `scripts/lib/images.mjs`, fixed by a JSON import instead of an exemption; 2 in `test/unit/boundaries.test.ts`, 4 in `test/unit/capture.test.ts`; the rest under `tools/delivery/**`).

C1 notes: startup (container creation, image pull and Testcontainers' wait strategy, or `compose up`) and SQL readiness share one budget, so SQL readiness only gets what startup left; command timeouts are capped by the remainder. `KEYLOOP_SETUP_BUDGET_MS` can only lower the budget (used by the Compose negative control: 700 ms, startup used about 620 ms, SQL got 76 ms, safe diagnostics were logged and the project was removed). The Compose restart in the persistence proof is a second startup with its own 60 s budget. Teardown is separate and not counted. The official-image hosted run and the labelled local alternate-image mode both use the same code path.

C2 notes: the checker now rejects any reference to `process`, `globalThis` or `global` in `src/domain/`, not only `process.env`; property names, strings and comments stay accepted (healthy lookalike control).

## Resume round: mutation controls and ownership labels

| ID | What | Evidence |
| --- | --- | --- |
| MUT | Controls for the surviving mutants of the unit-only StrykerJS run at `0f84490` (score 0.5166; `src/` is byte-identical between `0f84490` and this round). Spec file `test/unit/mutation-controls.test.ts` `faba0640f854f124ad8a555898cef8d653550ea2a8cab775e213f305e9e8304e`. Sample of 13 survivor lines mutated by hand: the existing suite lets all 13 survive, the new controls kill all 13. The full repaired `mutation-check` run on `da17e53` (same seven files, same unit command, threshold 0.6): **score 0.7488, exit 0, 158 killed, 53 survived** (was 0.5166, 109 killed, 102 survived) - [mutation-check](MUT-mutation-check.md), [raw JSON](MUT-mutation-check.json) | [existing suite: 13 survived](MUT-sample-red-existing-suite.txt) [new controls: 13 killed](MUT-sample-green-new-controls.txt) |
| OWN | Per-run owner labels on Testcontainers, server-smoke and Compose resources (container, volume, network); exact-ID plus label guarded cleanup; foreign and unlabelled decoys untouched; spec files `test/unit/owned-resources.test.ts` `49188920f2ffd52fcb7785279462f4040ffd099fa12f660866da58b3088f218c`, `test/integration/ownership.test.ts` `2ebb831f0631327a8302239236168c41f1cc8c2e153f8dde7e9eef4b5592c44e` | [unit red](OWN-unit-red.txt) [unit green](OWN-unit-green.txt) [Compose red](OWN-integration-red-compose.txt) [integration green](OWN-integration-green.txt) [incident record](incident-2026-11-25.md) |

Mutation notes: `src/server.ts` (43 survivors) is a process entry point exercised through the real executable in `test/integration/lifecycle.test.ts`, not by unit tests, and the unit-only scope does not run it. Three `src/adapters/postgres.ts` survivors at lines 87, 88 and 97 are redundant defensive guards (`released`, `settled`) that overlap, so each single mutation is behaviorally equivalent; `src/lifecycle.ts` line 42 (`{ current: undefined }` to `{}`) is equivalent at runtime. The remaining lines are killed by the controls above.

## Notes a reviewer should know

- **Seed versus product red.** The empty seed has no `package.json`; its failing `npm test` is [seed evidence only](seed-probe.txt).
- **Temporary seams.** To obtain real assertion failures the runner and seams were created first: a deliberately shared-instance `buildApp` (T0-02), an app with no routes (T0-03/04/05/07: expected 200, actual 404) and a naive readiness probe with no deadline or cleanup (T0-06). Each red was captured against that seam and the identical unchanged test then passed against the real code. Where a test harness bug (not production behavior) surfaced it was fixed and the red was re-captured against the same seam (see the AI log).
- **T0-06 integration red is narrower than the unit red.** The readiness pool's driver timeouts (`connectionTimeoutMillis`, `query_timeout`) are defense in depth and already bounded the stalled-DB case under the naive probe; the integration red therefore comes from the saturation control (a probe sharing the saturated application pool never settles), while the exact 500 ms, late-acquisition, single-flight and cleanup assertions are proven red in the fake-clock unit tests.
- **Self-tests.** `node tools/delivery/check-bootstrap.mjs --self-test <criterion>` builds only temporary fixtures, accepts the good one and rejects each bad one with the named rule; its exit 0 means the negative controls behaved, and the nested validator exits (1) are printed. Static fixture reds that report "missing required file" are valid for required docs and configuration; the real-tree reds show the same validator failing before the artifact existed. Compose, tooling and boundaries validators were written before their artifacts, but their real-tree reds were not captured; their fixture reds are synthetic and unaffected by that ordering.
- **Scanner findings on this repository.** The first live scans of the repository found real issues that were fixed rather than excepted: Semgrep `npm-missing-minimum-release-age` for `.npmrc` (fixed with `min-release-age=7`), and OSV GHSA-3g3m-2fjr-6pw4 (glob 10.5.0) and GHSA-g3hv-75wg-m249 (minimatch 9.0.9 and 10.2.6), moderate advisories in dev dependencies reached through `testcontainers -> archiver`. They are resolved by `package.json` `overrides` (`archiver` 8.0.0, whose dependency tree drops `archiver-utils`/`glob`, and `readdir-glob` using `minimatch` 11.0.9). The repository does not use Testcontainers' file-copy features, so the override does not change tested behavior. The original transcripts of those two failing runs were overwritten by the green reruns; the advisory IDs above come from the raw reports at the time.
- **Network flakiness.** GitHub API/release downloads and Docker Hub were intermittently unreachable from this workstation; the scanner installers retry with bounded attempts and fail as infrastructure, never as a clean scan.
- **Not claimed here.** Hosted CI, official-image default-Ryuk startup, the CodeQL job being skipped on the private repository and the exact-head run conclusions are external gates recorded in the PR; the T0-19 helper is deferred, not executed.

## Timeboxed corrective batch (independent L2 findings F1, F2, F3, ownership, T0-05)

Each fix was reproduced red first with a focused control, then the same unchanged control went green. Full local gate on this batch: [final-verify-batch.txt](final-verify-batch.txt) (alternate-image mode, Ryuk off, 22 test files / 111 tests, exit 0, run only after the Compose teardown guard was in place).

| ID | Finding | Evidence |
| --- | --- | --- |
| F1 | The last SQL attempt and its backoff ran a full 500 ms / 100 ms past the shared deadline; the in-flight client was never closed on expiry. Now each attempt and backoff is capped by the time that remains, the socket is destroyed on expiry and `boundedSetup` also cuts off a `waitReady` that ignores its own deadline. Diagnostics and cleanup are timed separately. | [red](F1-red.txt) [green](F1-green.txt) (`test/integration/last-attempt.test.ts`, real loopback stalled server, 150 ms tolerance) |
| OWN2 | Compose teardown ran a project-scoped `compose down -v` before any identity check, and the sweep afterwards only proved zero leftovers. Teardown is now the exact-ID plus label guarded per-resource sweep on both the failure and normal paths; there is no `compose down`, and explicit `compose stop`/`start` first require a container verified as owned. Wrong-label or unverifiable IDs are never deleted. The control runs the smoke against an intercepted `docker` executable (no real or foreign resource is touched). The existing real Compose assertion now expects the sweep itself to report `containers:1, volumes:1, networks:1` instead of zeros after a `down`. | [red](OWN2-red.txt) [green](OWN2-green.txt) [unit red](OWN2-unit-red.txt) [unit green](OWN2-unit-green.txt) |
| F2 | The domain checker rejected a lexically bound name `process` (for example a parameter). It now asks the TypeScript checker whether the identifier resolves to a binding declared in the file; the three ambient bypasses and direct access still reject. | [red](F2-red.txt) [green](F2-green.txt) |
| F3b | A dangling terminal or parent symlink was treated as a missing component, so the writer could open the original pathname through it. Only a definite ENOENT on `lstat` is now missing; an unresolvable symlink, loop or other error fails closed. Nested new outputs, the exact ESLint glob scope and the `src` negative are unchanged. The writer control uses a dangling link whose target sits in owned scratch. | [red](F3b-red.txt) [green](F3b-green.txt) |

The follow-up F2 fixtures cover runtime reads through TypeScript ambient declarations. [F2b red](F2b-red.txt) · [F2b green](F2b-green.txt)

The Compose lifecycle replay covers the successful restart and refusals for an absent, ambiguous or differently owned database container. Both runs used the same fixture, with the fake PostgreSQL readiness column typed as `int4`. Three cases failed at `d1114c6` and all four passed with the exact-ID fix. [OWN3 replay red](OWN3-replay-red.txt) · [OWN3 replay green](OWN3-replay-green.txt)

### T0-05 historical red limitation

The committed [T0-05 red](T0-05-red.txt) captured both T0-05 tests failing at the first healthy-state assertion (route missing, 404) before the database was stopped or its port republished. It therefore proves the test harness failed in a seeded no-route state, not that the outage or recovery assertions fail against a faulty implementation. The capture bytes are preserved unchanged. The outage and recovery behaviour is evidenced by the [green capture](T0-05-green.txt), and again by the exact-head local and hosted integration runs. No outage-specific isolated red was added in this batch.
