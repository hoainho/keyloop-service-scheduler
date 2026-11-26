# Early T3 UTC domain checkpoint

Local implementation on T0 `103d1913d986b405704fe20a5bde804b3777e985`. The tests are pinned at `30b0c7f0c1a8e6cc07a645fbfece6e011f0687ec` and the implementation at `123e2251f89838bcb11cecf91a6e2e567f13508b`. The independent T0 verifier recorded exit 0 and 100 passing tests on this exact T0 SHA with the local alternate PostgreSQL 16 image and Ryuk off. Its specification verdict was SPEC_FAIL. The open findings concern SQL setup deadlines, boundary-checker false positives, file-writer containment, Compose cleanup ownership and the historical outage/recovery red. The early-core authorization defers fresh real Compose and full verification until the guarded base transition.

## Domain assumptions

The caller supplies UTC epoch nanoseconds, one dealership's canonical UUIDs, positive confirmed occupancy intervals grouped by resource, and an explicit clock instant. Each distinct opening keeps its own grid, including adjacent openings. The domain sorts openings, collapses exact repeats and rejects empty, reversed or otherwise overlapping openings. The calendar adapter will validate local wall-clock configuration before creating these intervals. Counted skills are distinct service-type IDs. A caller that knows the vehicle can pass its busy intervals to availability. The pair allocator can be used independently of the offer grid.

## Reproduce the local checks

Use Node 22.22.3, npm 10.9.8 and `CAPTURE_BASE_SHA=103d1913d986b405704fe20a5bde804b3777e985`. Every log below was produced by `node tools/delivery/capture.mjs <output> -- <command>`. The preflight was captured outside the worktree to retain a clean provenance header. Unit checks use the repository configuration without starting a database.

| Proof | Command passed to capture | Observed result |
| --- | --- | --- |
| [Fresh preflight](preflight.txt) | `sh -ec 'npm ci && npm run test:unit && npm run typecheck && npm run build && npm run check:boundaries'` | 86 inherited tests passed, exit 0 |
| Grid, time, normalized openings, full resource and vehicle occupancy, allocation order and ties | `node_modules/.bin/vitest run test/unit/availability.test.ts test/unit/allocation.test.ts --reporter=verbose --reporter=./test/helpers/require-executed-reporter.mjs` | [13 failed, exit 1](core-red.txt) then [13 passed, exit 0](core-green.txt) |
| UUID-only technician control | `npm run test:unit -- test/unit/allocation.test.ts -t SCARCE-SKILL-ORDER` | [Oil first failed, inspection first passed, exit 1](uuid-only-red.txt) then [both passed, exit 0](uuid-only-green.txt) |
| Occupancy endpoint control | `npm run test:unit -- test/unit/allocation.test.ts -t 'entire half-open interval'` | [Adjacent busy interval incorrectly blocked a pair, exit 1](closed-end-red.txt) then [passed, exit 0](closed-end-green.txt) |
| [Checkpoint](checkpoint.txt) | `sh -ec 'npm run test:unit && npm run typecheck && npm run build && npm run check:boundaries && npm run lint && npm run format:check'` | 99 tests passed in 18 files, exit 0 |

To reproduce the behavioral red, use the tests commit and supply only `export function availableSlots() { return []; }` in `src/domain/availability.ts` and `export function allocatePair() { return null; }` in `src/domain/allocation.ts`. The oracle enumerates every minute in each generated case and checks minute-by-minute occupancy independently of the production step and overlap predicates. Its 250 cases replay with seed `0x7a310c`.

The two focused negative controls changed one expression each at the implementation commit. The UUID-only control replaced `new Set(candidate.serviceTypeIds).size` with `0`. The endpoint control changed `block.startNs < slot.endNs` to `block.startNs <= slot.endNs`. Each control was restored before its paired green. All test files remained identical throughout.

## Native terminal capture tooling

Nho approved native macOS VHS v0.12.1 for the T3–T9 terminal recordings. The [owner recipe](../../../tools/media/README.md) uses seven SHA-256-pinned archives, project-scoped libraries and a private directory per recording.

The manual entrypoint and media checks had [five failing assertions](native-tool-red.txt) on an inert validator and a launcher that discarded the real VHS parser exit. The [unchanged checks passed](native-tool-green.txt) with validation and exit propagation implemented. They exercise the inclusive 120-second and 8,000,000-byte limits and a corrupt video packet with readable container metadata.

The [synthetic tooling receipt](native-tool-probe.txt) records the native header, echo command, full decode, measured duration, byte count and MP4 SHA-256. The scratch tape SHA-256 was `408cb7642bfac76dbf7b5c6c8f32b8b506a2264338a98e1f6962a86889246662`. A separate ffprobe frame count read 70 frames. The live availability recording remains due after T2 integration.

## Coordinated T2 integration

- Verify guarded T0 and the eventual T2 head, run and record the full inherited baseline, then rebase the local core onto that T2 head.
- Add the real Temporal/IANA adapter and application port. Exercise London and Lord Howe gaps, folds, short and long days, elapsed durations and UTC round trips. Integrate seeded fast-check tests and ADR 0005 evidence. `npm ls fast-check --all` returned an empty tree on this T0 base.
- Implement and exercise the advisory GET and PostgreSQL repeatable-read, read-only snapshot barrier. Run unit and integration suites, the full verification gate and the measured Stryker pilot.
- Exercise the live API demo script and record and decode its bounded availability clip with the native capture tool. Publish one T3 PR after the coordinated transition.

The project-scoped NanoBrain query, symbol and impact requests each returned `workspace "keyloop-service-scheduler" not found`. The workstation session-context lookup returned zero matches.
