# 0001 Private-repository security gates

## Status

Accepted. Approved by Nho on Nho #42 (Nick #44) after the code-scanning probe described below.

## Context

`gh api repos/hoainho/keyloop-service-scheduler/code-scanning/alerts` returned HTTP 403 "Code scanning is not enabled for this repository" (reported by the coordinator; not re-run here). The repository is private. The 403 is **not** read as an entitlement or as permission to change anything: no paid feature is enabled and repository visibility is not changed.

## Options

1. Enable GitHub code scanning / CodeQL on the private repository. Rejected: requires a paid entitlement that was not approved.
2. Make the repository public so CodeQL runs. Rejected: no visibility change is approved.
3. Skip static security analysis. Rejected: unacceptable for a submission whose brief expects verified quality.
4. A blocking open-source suite plus a dormant, guarded CodeQL job. **Chosen.**

## Decision

Four checks run in CI and locally and all block (`npm run security`):

- **Semgrep OSS**: pinned engine (project venv, hash-locked requirements), live packs `p/typescript`, `p/nodejs`, `p/owasp-top-ten`, `--metrics=off --error`; SARIF is a private workflow artifact only and is never uploaded to code scanning. Pack hashes and fetch time are recorded as provenance.
- **npm audit** at `--audit-level=high --include=dev`, raw JSON and exit status preserved.
- **OSV** (`scan source --lockfile`), pinned binary with per-platform SHA-256.
- **ESLint security** over the reviewed rule list in `tools/security/eslint-rules.json`, every rule an error everywhere, `--max-warnings=0`; `lint` and the gate load the same policy. **One exemption, approved by Nho #42 2026-11-25:** `security/detect-non-literal-fs-filename` is off only for the exact globs `test/**` and `tools/delivery/**` (repo-owned constants and local CLI arguments, no network input, nothing there ships). It stays an error for all of `src/**` and everywhere else, including `scripts/**`; the exact globs are listed in the manifest and a `src/**` negative control proves the rule still fires. Evidence and report writers whose output path is dynamic route it through `tools/delivery/safe-path.mjs`, which refuses a resolved path (symlinked parents followed) outside the repository root or the writer's own temporary directory.

Wrappers separate scanner findings from infrastructure failures (exit 1 vs exit 3); any unknown status fails closed and a registry or network failure blocks rather than passes. `security/exceptions.json` is empty by default; a real exception needs advisory ID, exact package and version, reason, a recorded Nho #42 approval and an expiry at most 14 days from approval. There are no Semgrep or ESLint waivers.

CodeQL pending public visibility: this is the recorded state. `.github/workflows/codeql.yml` holds all CodeQL steps in one job guarded by an exact Boolean check (`toJSON(github.event.repository.private) == 'false'`), so a private, null, missing or malformed value skips the job and only a literal `false` runs it. Triggers are limited to `push` and `pull_request`; global permissions are `contents: read`. This records the plan for a public repository; it does not state or imply that visibility will change.

## Consequences

- Live Semgrep packs can drift and turn every stacked PR red without any code change; there is deliberately no waiver, so the response is to review the finding.
- Advisory services evolve; the stored reports and timestamps are evidence of one run, not a timeless "secure" claim.
- Private pushes and pull requests show the CodeQL job as skipped by design.
- No SARIF reaches the GitHub security tab.

## Linked tests

- `node tools/delivery/check-bootstrap.mjs codeql` and `node tools/delivery/check-bootstrap.mjs --self-test codeql` (guard evaluated against private, public, null, missing and malformed contexts)
- `node tools/delivery/check-bootstrap.mjs security-adr`, `semgrep`, `exceptions`, `security-rules`
- `test/unit/eslint-scope.test.ts` (rule scope, `src/**` negative control, manifest globs) and `test/unit/safe-path.test.ts` (valid and `../`/symlink escapes)
- `npm run security` and the per-criterion captures in [T0 evidence](../evidence/T0/README.md)
