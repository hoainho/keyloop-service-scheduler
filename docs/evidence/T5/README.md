# T5 appointment lifecycle

The inherited T4 commit was `63708ca0e3883c9b65316990c1d312525179b93a`. On its clean tree, Node 22.22.3 installed the lockfile and completed all 380 tests, four security checks and server smoke. All PostgreSQL captures below used the official PostgreSQL 16.16 digest with default Ryuk. [Inherited verification](inherited-t4.txt)

## HTTP and SQL evidence

| Criterion | Observation |
| --- | --- |
| Tenant reads and cancellation | Two populated dealerships received separate lists. Unknown and foreign IDs returned safe 404 problems. Two cancels returned the same v2 record and timestamp. A new booking acquired the released interval under a new ID. |
| Replay and concurrency | An equivalent offset and uppercase UUID replayed the original receipt after a later move. Source and target scope checks preceded key lookup. Two keys with one expected version produced one 200 and one 409. Cancel racing a move produced a serial history. |
| One committed interval | An autocommit observer sampled the original interval while a writer waited at an advisory barrier. After release it saw the new interval on success, or the old interval after an external exclusion or a terminated writer. A separately booked interval for the same vehicle was excluded from the conflict offers. |
| Locking and rollback | With the role default set to repeatable read, both mutations recorded explicit read committed isolation. A move waiting for the appointment row held the dealership lock. A lock timeout and a receipt constraint failure preserved the original confirmed row, event, revision and key counts. |
| Catalog and history | A second 90-minute service UUID left the moved appointment and its historical revisions at 60 minutes under the original service UUID. The joined revision and event sequence was Confirmed v1, Rescheduled v2, Cancelled v3. |
| Existing and future revision tuples | Migration 0003 copied a real v1 Confirmed snapshot. An unreconstructible historical event rolled the migration back. Wrong version tuples, deletion of a referenced revision and updating its referenced version returned SQLSTATE 23503 naming `outbox_revision_fk`. |
| Strict future start | At equality with the injected clock the move originally returned 200. The identical case now returns 422 and the original interval remains confirmed. [Red](future-red.txt) · [Green](future-green.txt) |

The four-file run captured 17 failing cases on T4, then the same 17 passing cases on T5. The additional clock-boundary case has its own capture pair. The migration-cycle pair checks the complete table set, ledger checksums and down/up behavior. [Lifecycle red](lifecycle-red.txt) · [Lifecycle green](lifecycle-green.txt) · [Migration red](migration-red.txt) · [Migration green](migration-green.txt)

## Replay the evidence

Use Node 22.22.3 and the repository's Docker fixture. From the repository root run

```sh
node_modules/.bin/vitest run test/integration/appointment-lifecycle.test.ts test/integration/reschedule.test.ts test/integration/appointment-revisions.test.ts test/integration/lifecycle-demo.test.ts
node_modules/.bin/vitest run test/integration/migrations.test.ts -t MIGRATION-CYCLE
```

The recordings show real, synthetic HTTP calls against a listening Fastify server. A separate SQL client checked committed counts and revision intervals after each demo. To recreate them, set `KEYLOOP_VHS_DIR` to the prepared native kit and `KEYLOOP_T5_RECORD_DIR` to an existing directory with unused output names, then run the lifecycle-demo test. [Capture tool](../../../tools/media/README.md) · [Decode receipts and database rows](media.txt)

| Scenario | Recording | Decoded frame |
| --- | --- | --- |
| Cancel, repeat and rebook | [4.92 s MP4](cancel.mp4) | [PNG](cancel.png) |
| Move the original ID and replay | [5.00 s MP4](reschedule.mp4) | [PNG](reschedule.png) |

## Implementation provenance

Codex CLI 0.171.0, session `01a216c4-68f1-7c62-84e9-a1022c2558cb`, model `gpt-6.2-astra`, high effort. The managed alternate Personal Pro subscription showed 3% weekly usage at launch. Login used ChatGPT and the worker environment contained no API-key variables. The scoped session-context lookup returned zero documents. NanoBrain returned workspace not found for the project-name search, symbol and impact requests. Implementation used the pinned plan, ADRs 0004 and 0006, approved T2 N2 schema and inherited T4 sources.

The first clean implementation run passed 399 tests, then stopped at the README check. The introduction now identifies authentication as planned for T6. [README check red](readme-red.txt) · [Green](readme-green.txt)

Clean commit `c9cf423188c8577de65f518bdd686081a7e0ed22` completed `npm ci && npm run verify` with 399 passing tests in 52 files, all four security checks and server smoke. The receipt records exit 0. [Full verification](full-verify.txt)

At 07:50:37 UTC the session counters showed 147,109 uncached input tokens, 10,921,984 cached input tokens, zero cache-write tokens and 34,119 output tokens. The largest request was 174,271 input tokens. Using standard short-context rates, the first 18 minutes 43 seconds were approximately USD 6.91 equivalent on the subscription. [OpenAI model rates](https://developers.openai.com/api/docs/models/gpt-6.2-astra)

## M05/M06 regression follow-up

Nick item #49 checkpoint e1691 was partial. The completed independent mutation log at `/tmp/keyloop-r6rev-1795749200/mutations.out` ends `DONE`: 12 of 14 mutants were killed; M05 and M06 survived the original 18 lifecycle cases. Those historical captures were not changed or rerun.

The shipped production code at `2b71abf280b7d4687c2566c3a967c4bae8d9e611` is correct for both cases; this follow-up adds regression coverage only. `lifecycle-postgres.ts` passes the source vehicle and excludes its appointment ID to `findAlternatives` after the writer rolls back. `readDay` excludes that ID, retains all other confirmed reservations, and derives vehicle occupancy independently of bay/technician occupancy. The previous external-conflict fixture requested 11:00 while the source occupied 09:00, outside the alternatives search; it also occupied both qualified technicians at 11:00, masking the vehicle-criterion mutation.

The new `MOVE-CONFLICT-ALTERNATIVES` case reuses `lifecycleFixture`, `requestBody` and `book`: source V11 occupies 10:00–11:00 on T11/B11; another confirmed V11 reservation occupies 09:00–10:00 on T12/B12. Moving the source to 09:00 returns 409 `vehicle_conflict`. Its alternatives must include 10:00–11:00 but must not include 09:00–10:00, even though T11/B11 are free then. SQL snapshots, source revision/event history and appointment/event/key counts remain unchanged after the failed move.

| Capture | Exit | Observation |
| --- | --- | --- |
| [Inherited-green preflight](mutation-inherited.txt) | 0 | Exact `npm ci && npm run verify` on the clean initial head: 399/399 tests, security and server smoke passed. |
| [M05 red](alternatives-m05-red.txt) | 1 | Exactly the source-eligibility assertion fails; offers begin at 11:00 instead of 10:00. |
| [M06 red](alternatives-m06-red.txt) | 1 | Exactly the other-vehicle-reservation assertion fails; 09:00 is incorrectly offered. |
| [Unchanged production green](alternatives-green.txt) | 0 | Identical test and assertions pass; offers begin at 10:00, 11:00 and 12:00. |
| [Final focused gates](alternatives-final.txt) | 0 | Static checks, all four lifecycle files, documentation contracts and blocking security checks. |

For the two red captures, only the `findAlternatives` call inside `createLifecycleStore().alternatives` was temporarily mutated, one mutation at a time: M05 replaced the final `source.appointmentId` argument with `undefined`; M06 restored that argument and replaced `{ ...source, startAt: move.startAt }` with `{ ...source, vehicleId: undefined as unknown as string, startAt: move.startAt }`. Both edits were removed before green; no production change is retained. The test file was unchanged throughout all three captures. Each mutant causes one distinct assertion failure in the single executed test.

Replay green from the repository root:

```sh
export PATH="$HOME/.nvm/versions/node/v22.22.3/bin:$PATH"
export PYTHON="$HOME/.local/bin/python3.12"
export KEYLOOP_TEST_RUN_ID=pr6-sol-replay-unique
unset KEYLOOP_LOCAL_IMAGE_MODE TESTCONTAINERS_RYUK_DISABLED
node tools/delivery/capture.mjs docs/evidence/T5/alternatives-replay.txt -- node_modules/.bin/vitest run test/integration/reschedule.test.ts -t MOVE-CONFLICT-ALTERNATIVES
```

All captures used official PostgreSQL 16.16/default Ryuk. The inherited scanner venv uses Python 3.12.0; subsequent commands pin Python 3.12.15 process-locally without modifying that existing installation. Fixture setup retains the shared 60-second budget. Teardown closes Fastify/pool sessions, drops only the per-test database, closes the proxy, and removes only the recorded Docker ID after verifying `keyloop.test.owner` equals that invocation's unique run ID; no broad cleanup or foreign resource changes.

Implementation selector: `openai-codex/gpt-6.1-sol:high`, subscription OAuth, fallback disabled, no helper or model switch. Native OMP journal: `/tmp/nick-keyloop-sol-handoff/pr6-sessions/2026-11-27T03-35-54-612Z_01a21b12-ebf4-76ec-baf4-94d81d409c0e.jsonl`. This is author evidence, not independent review or approval.
