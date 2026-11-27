# T9 official image preload on linux/arm64

On Docker Engine 20.10.16, the helper fetched the pinned PostgreSQL and Ryuk bytes from Docker Hub, built both archives, verified them and ran both `docker load` commands. Docker reported `Loaded image: postgres:16-alpine` and `Loaded image: testcontainers/ryuk:0.14.0`. PostgreSQL's tag was newly available. Both digest-qualified references and Ryuk's tag already resolved before the run. The two loads therefore demonstrate archive acceptance on a populated daemon. A cold daemon's digest lookup remains untested. [First acquisition and load](real-acquire-load.txt) · [Before](daemon-before.txt) · [After](daemon-after.txt)

| Image | Loaded config ID | RepoDigests reported after loading | Ordered rootfs |
| --- | --- | --- | --- |
| `postgres:16-alpine` | `sha256:31b7df755869f3d5b0a8a87e0f29ea85cac62a522f008681d304e311160d181f` | `["postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d"]` | All 10 diff IDs matched |
| `testcontainers/ryuk:0.14.0` | `sha256:52785d2485ac7df684b8740e233427b5ed4d0ee39132f1bb54ddc54df767bf38` | `["testcontainers/ryuk@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0"]` | Both diff IDs matched |

The integration test used the project's default official digest and default Testcontainers reaper. The SQL readiness query returned value 1 and PostgreSQL 16.16. The running reaper shared the database container's Testcontainers session label and matched the pinned Ryuk config. Guarded disposal removed the database container and its attached anonymous volume. The initial four running containers retained their IDs, image IDs and start times. All 16 initial images and all 24 initial tag/digest associations were preserved. PostgreSQL's tag was the one additional association. The final snapshot also saw two running container IDs that differed from the checkpoint's disposed database fixtures. The helper left them running. [SQL, reaper and cleanup](real-sql.txt) · [Daemon comparison](daemon-preservation.txt)

## Repeat the proof

Use Node 22.22.3, the current Linux daemon's architecture and a new output directory. The allowed targets are `linux/arm64` and `linux/amd64`. The real load in this checkpoint exercised arm64. The previous offline checkpoint verified the recorded registry metadata and selection for both architectures. [Offline handoff](offline-handoff.md)

```sh
platform=$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')
bash scripts/preload-images.sh --platform "$platform" --output reports/preload
npm run test:integration -- test/integration/preload-images.test.ts -t T0-19
```

The host helper makes sequential HTTPS requests with anonymous, repository-scoped pull tokens. Each request has a size limit, connection timeout, redirect limit and a time limit within the shared ten-minute network budget. The downloader requests objects by digest. The existing converter verifies the source chain and ordered diff IDs, and the archive verifier checks both archives before the first load. A conflicting local tag stops the batch. A fresh check of each tag immediately precedes its load.

The output directory contains `postgres.tar`, `ryuk.tar` and `proof.json`. The JSON records the separate tag and index-digest lookup results before and after loading. A missing digest lookup is recorded as null. A second execution on this host used a new directory and loaded the matching images again. The first pair of verified archives and both proof files remain under the ignored reports directory. The two duplicate replay archives were removed by their exact paths. [Replay](real-acquire-replay.txt)

## Checkpoint evidence

| Check | Observed result |
| --- | --- |
| Clean inherited baseline at `5edc91fdd0ddb5e892c13dd49f89a892b4ed457d` | `npm ci` and the three focused Vitest files exited 0, 22 tests passed. [Baseline](real-baseline.txt) |
| T0-only deferral gate | `node tools/delivery/check-bootstrap.mjs preload-plan` exited 1 on the inherited checkpoint because it still forbids T9 helper files. [Inherited exit 1](real-deferral-gate.txt) · [Final exit 1](real-final-deferral-gate.txt) |
| Host acquisition and load controls | Six tests failed on the original CLI, exit 1, then passed, exit 0. Wrong pin, altered Ryuk layer, missing blob and conflicting second tag refused before any load. A wrong ordered rootfs after the first simulated load prevented the second. The successful simulated run exercised an absent digest lookup. [Red](real-controls-red.txt) · [Green](real-controls-green.txt) |
| Retry after missing blob | The first implementation left its empty output directory behind. The unchanged retry assertion failed, exit 1, then passed, exit 0. [Red](real-retry-red.txt) · [Green](real-retry-green.txt) |
| Corrupt real-archive control | The production archive verifier rejected a generated archive with the official manifest and altered config bytes, exit 1 with `config digest mismatch`. [Command and diagnostic](real-corrupt-archive.txt) |
| Final unit and static checks | `npm run test:unit -- test/unit/preload-images.test.ts -t T0-19` passed all 19 cases. Bash syntax, lint, types, format and boundaries exited 0. [Unit](real-unit-final.txt) · [Static](real-static.txt) |
| SQL proof correction | The initial SQL run returned PostgreSQL 16.16 but the test incorrectly expected a 36-character session ID. The installed Testcontainers implementation hashes its UUID and takes 12 hex characters. The corrected test verified the shared session, running reaper image and exact resource cleanup. [Initial exit 1](real-sql-session-assumption.txt) · [Corrected exit 0](real-sql.txt) |

Implementation used the retained managed ChatGPT Pro Codex session `7ff348a0-d459-46f9-920a-3d991c4c1de4`, OpenAI model `gpt-6.2-astra`. The scoped NanoBrain session-context lookup completed with zero matches.

For final T9, rebase onto the verified T8 base, record inherited and final full verification, reconcile the historical deferral gate, and finish hosted proof, submission wiring and owner demo recordings. This checkpoint remains local.
