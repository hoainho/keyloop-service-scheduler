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

## Dealership calendar and generated properties

The local branch continues from `973f6004439e5513a1653f0b5ea7bdf90623b58d`. Its [fresh preflight](calendar-preflight.txt) passed 99 unit tests, types, build and boundaries. Separately, a clean scratch checkout of accepted T0 `93ffefcfcc2117e0461c9815cec45f069ad77e5b` passed the [same scoped checks](calendar-accepted-t0.txt) after a fresh install. An earlier scratch archive lacked Git metadata, and a subsequent capture-root override changed the outside-root test's setup. The recorded checkout run used the repository's default capture root.

Production uses `@js-temporal/polyfill@0.5.1` on Node 22.22.3. Generated tests use the dev dependency `fast-check@4.10.3`, the latest stable version old enough for the repository's seven-day minimum at this checkpoint. The lockfile adds these packages, `jsbi@4.3.2` and `pure-rand@8.4.2`. The application owns the calendar port. Its adapter validates all seven catalog weekdays, maps local day bounds to UTC independently, rejects ambiguous or nonexistent configured endpoints (including 1440), and formats exact instants as UTC. Dates with a skipped midnight use their first actual instant as the day start. A wholly skipped requested date is invalid.

London fixtures cover 23- and 25-hour days. Lord Howe fixtures cover 23.5- and 24.5-hour days. Fast-check seed `42047` exercises invalid boundaries in each gap and fold. Seed `314159` compares valid endpoints against independently specified offsets. Seed `470042` compares the complete slot grid to a minute-by-minute feasibility oracle with generated occupied bays and technicians, including unqualified technicians. Seed `20260407` tests adjacent busy intervals and an injected clock one nanosecond past a grid start.

Run `node_modules/.bin/vitest run test/unit/calendar.test.ts --reporter=verbose --reporter=./test/helpers/require-executed-reporter.mjs`. The red adapter returned zero day bounds, empty openings and an empty UTC string. All 17 tests failed before implementation. A test-only type annotation was corrected after the initial green. Both [final red](calendar-red.txt) and [final green](calendar-green.txt) used the identical corrected file, SHA-256 `e4ee639bd84820025a974aef8316fd7dade14abda65980503e8f22e219de60ae`. The implementation commit is `ba99d5d49a0e278550b69b7c75cf89362ba11dd3`. [Scoped checkpoint output](calendar-checkpoint.txt)

## Coordinated T2 integration

- Verify guarded T0 and the eventual T2 head, run and record the full inherited baseline, then rebase the local core onto that T2 head.
- Connect the snapshot use case to the calendar port and link the rebased DST/property evidence from ADR 0005.
- Implement and exercise the advisory GET and PostgreSQL repeatable-read, read-only snapshot barrier. Run unit and integration suites, the full verification gate and the measured Stryker pilot.
- Exercise the live API demo script and record and decode its bounded availability clip with the native capture tool. Publish one T3 PR after the coordinated transition.

The project-scoped NanoBrain query, symbol and impact requests each returned `workspace "keyloop-service-scheduler" not found`. The workstation session-context lookup returned zero matches.
