# T0-19 preload helper: DEFERRED to T9

Status: **DEFERRED**. The optional curl-based official-image preload helper is not implemented in T0 and no prototype, script or fixture for it exists in this branch. This deferral is not an executed or green helper run.

## Decision

Nho's latest direction allows the helper in T0 only if its timebox permits; otherwise it is owned by T9 demo preparation with unchanged acceptance. Binding decision 1 for this attempt chose the deferral. Reason: the T0 timebox is consumed by the mandatory acceptance criteria T0-01..T0-18 and by hosted official-image/default-Ryuk proof, which does not depend on the helper.

## Handoff

- **Owner:** T9 (submission and demo preparation).
- **Timing:** during T9 demo preparation, before the owner's recording, and not later than the T9 review freeze.
- **Scope:** `scripts/preload-images.sh`, `scripts/images/**`, `tools/images.lock.json`, `test/unit/preload-images.test.ts`, `test/integration/preload-images.test.ts`. Allowlist exactly `library/postgres:16` and `testcontainers/ryuk:0.14.0` pinned by immutable digests for linux/arm64 and linux/amd64 (registry metadata is preserved in [the tooling spike report](tooling-spike-report.md) when the planning evidence is available; it is not proof that anything loaded). The helper must never change Docker daemon settings, proxies or restart Docker, never accept arbitrary images or pins and never disable cleanup.
- **Required behavior (unchanged):** verify index bytes, platform manifest, config and every layer digest against the pinned chain before conversion; build a Docker-load-compatible archive from verified bytes; `docker load` and compare loaded config/image ID, OS/architecture and rootfs; record RepoDigests only where preserved and test digest-qualified lookup separately. Default and hosted mode stay official digest images with Ryuk enabled.

## Same proof commands (to run in T9)

- Controlled red then green unit proof: `npm run test:unit -- test/unit/preload-images.test.ts -t T0-19`
- Corrupt-archive rejection: `bash scripts/preload-images.sh --verify-archive "$BAD_ARCHIVE" --image postgres --platform linux/arm64`
- Real fetch, verify and load: `bash scripts/preload-images.sh --platform linux/arm64 --output reports/preload`
- Loaded identity and default startup: `npm run test:integration -- test/integration/preload-images.test.ts -t T0-19`

## What T0 still proves

Hosted GitHub Actions runs the official digest PostgreSQL image with default Ryuk against real SQL, readiness and cleanup; that is the authority for the official image. The local daemon cannot pull through its own proxy, so local runs use the labelled alternate-image mode (see [T0 evidence](README.md)), which proves only its stated provenance.

Validated by `node tools/delivery/check-bootstrap.mjs preload-plan`; that check validates the handoff, not helper success.
