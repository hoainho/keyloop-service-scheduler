# T9 offline preload checkpoint

The fixture suite passed 13 tests on Node 22.22.3. The unpublished branch starts at accepted T0 `93ffefcfcc2117e0461c9815cec45f069ad77e5b`. The clean-tree baseline ran `npm ci`, `npm run test:unit -- test/unit/images.test.ts -t image` (4 passed), `npm run typecheck`, `npm run format:check` and `npm run check:boundaries`. Each exited 0.

## Pins and inputs

`postgres` selects the official Docker Hub library image pinned by T0 in `tools/images.json`, tagged `postgres:16-alpine`. `ryuk` selects `testcontainers/ryuk:0.14.0`. Both accept `linux/arm64` and `linux/amd64`. The lock records both index digests and the manifest and config digests for each platform.

Pin provenance is the original tooling spike's `REPORT.md`, preserved as `docs/evidence/T0/tooling-spike-report.md` in planning commit `746e1e3dfe74b89bfd11414c97fd35739145ee57`. Both report copies hash to `cc33371dcf2df2fdd041dba5427a33db13b64a83573e510203592dece153fb20`. A local replay against the saved registry bytes matched the index digests, the selected manifest digests and sizes, and their declared config IDs for all four selections. Ryuk uses a Docker manifest list with OCI Linux children and uncompressed layers. [Metadata replay, exit 0](spike-metadata.txt)

For an already acquired image, put the original index bytes in `$SOURCE/index.json` and the original manifest, config and layer blobs in `$SOURCE/blobs/sha256/<hex>`. Use a new archive pathname in an existing output directory.

```sh
bash scripts/preload-images.sh --image postgres --platform linux/arm64 --source "$SOURCE" --output "$ARCHIVE"
bash scripts/preload-images.sh --image postgres --platform linux/arm64 --verify-archive "$ARCHIVE"
```

The converter checks the pinned index, platform selection, manifest, config and each layer before publishing. It also checks each uncompressed layer against its ordered rootfs diff ID. The archive contains the original config bytes, the uncompressed layers and Docker's manifest.json. Standalone verification checks the archive's regular-file membership, tag, config ID, platform and ordered diff IDs. It reads members through tar's standard output.

## Offline evidence

| Command | Result |
| --- | --- |
| `npm run test:unit -- test/unit/preload-images.test.ts -t T0-19` | The initial 12 assertions failed against the unimplemented offline command, exit 1. All 12 then passed unchanged, exit 0. [Red](offline-red.txt) · [Green](offline-green.txt) |
| `npm run test:unit -- test/unit/preload-images.test.ts -t 'Docker manifest list'` | The Ryuk-format regression failed with “unsupported index”, exit 1, then passed unchanged, exit 0. [Red](manifest-list-red.txt) · [Green](manifest-list-green.txt) |
| `npm run test:unit -- test/unit/preload-images.test.ts -t T0-19` | Final combined suite, 13 passed, exit 0. [Final run](offline-final.txt) |
| `npm run lint && npm run typecheck && npm run format:check && npm run check:boundaries` | All exited 0. [Static checks](static-final.txt) |
| `node tools/delivery/check-bootstrap.mjs preload-plan` | Exit 1. The T0 deferral rule requires the T9 helper, lock and tests to be absent. [Gate output](t0-deferral-gate.txt) |

The checked-in synthetic arm64 image has two generated tar layers, one gzip-compressed and one stored raw. Tests install the helper in a private directory and replace only that copy's lock with fixture pins. They inspect the generated archive using tar and independently hash its config and both layers. The corrupt-input cases exercise index, manifest, config and second-layer bytes, platform selection, missing and altered archive members, and retagging. The project lock rejects the synthetic index.

## Remaining T9 proof

1. Rebase the checkpoint onto verified T8, record its inherited full baseline, and reconcile the T0-only file-absence gate with T9 ownership before final verification.
2. Acquire the exact official bytes via real pull or host preload. Exercise real archive creation, Docker load, and comparison of image ID, OS/architecture and ordered rootfs. Record RepoDigests where preserved and test digest-qualified lookup separately.
3. Run PostgreSQL 16 and default Ryuk with owned cleanup, capture integration evidence and owner demo recordings, then finish full verification and the single T9 PR. This checkpoint used offline fixture archives and local registry metadata only.
