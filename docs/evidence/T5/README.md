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
