# T2 evidence

Read the [schema and migration guide](../../design/T2.md) and [approval record](schema-approval.md). The [preflight](preflight.txt) ran `npm ci && npm run verify` on clean T1 `9de071269192bd421bd9a95e38c127648d4ecc97`, using Node 22.22.3, the local alternate PostgreSQL 16.15 image and Ryuk off. All 100 inherited tests passed and the command exited 0. This run preceded the coordinator’s hold on the inherited Compose cleanup path.

## Released-base verification

The released T1 base `64d6910650b27039488bf615661b6b8dc65c6a23` passed all **117** inherited tests and full verification. Rebased T2 retained the SQL, runner, seed and five test files from the original 176-case checkpoint byte for byte. The shared workflow gained two steps in its existing docs and diagrams jobs. [Released baseline](released-baseline.txt) · [Original 176 cases](original-focused-176.txt) · [CI wiring proof](T2-CI-green.txt).

On clean source commit `e99574eab65ff965a056ed23aa9db8438faa8cca`, all **40 named commands** passed with **176 T2 case executions**. Their matching historical commands had **133 failing case executions** in total. Positive controls could already pass on the unprotected shape. Later lock-order and future-table cases have separate red captures. The [five-file integration command](focused-five.txt) executed 194 tests because the inherited npm script also selects the integration directory. The [clean full verification](full-verify.txt) passed **293/293** and all blocking security gates. These are local alternate PG16.15, Ryuk-off results. The draft PR records the exact hosted PR run, synthetic merge SHA and official PG16/default-Ryuk results.

The seven rebased database omissions each triggered the intended assertion. [Exact duration](released-omit-exact.txt) · [Service snapshot](released-omit-snapshot.txt) · [Bay](released-omit-bay.txt) · [Technician](released-omit-technician.txt) · [Vehicle](released-omit-vehicle.txt) · [Lower bound](released-omit-lower.txt) · [Upper bound](released-omit-upper.txt). The [ERD render](erd-final.txt), [T2 document check](docs-final.txt) and [inherited T1 controls](inherited-doc-controls.txt) all passed. Replacing the reviewed PNG with another valid image, removing the PNG and supplying malformed Mermaid each failed its check.

## Reading the tests

Each capture is named for a criterion, with its actual child exit status at the end. Focused runs use a new labelled container and independent databases for cases. The inherited npm script includes the integration directory as a Vitest filter, so nonmatching tests in other files appear as skipped when a title is selected. The reporter rejects zero executed tests.

- [Duration](../../../test/integration/duration.test.ts) distinguishes a short interval from a forged service snapshot, exercises 1 and 1440 minutes, elapsed time at DST transitions and generated range writes.
- [Tenant and outbox](../../../test/integration/tenant-fks.test.ts) exercises tenant/owner and skill relationships, all eighteen FK definitions, required NULLs and the versioned event envelope.
- [Bay and technician constraints](../../../test/integration/constraints.test.ts) and [vehicle constraints](../../../test/integration/vehicle-constraints.test.ts) isolate each exclusion. Separate commit and rollback tests record PostgreSQL's actual waiting and blocking PIDs.
- [Migration and seed](../../../test/integration/migrations.test.ts) exercises the CLI, ledger checksums, per-step rollback, real lock barriers, exact catalog comparison and independent refusals for down and seed. Fault migrations come from temporary directories through the same ordered-file, checksum, transaction and ledger code. The public CLI reads only reviewed packaged SQL.

The SQL reds ran on actual PG16 tables containing the fixture columns before constraint enforcement. No missing relation or failed container start counts as an intended red. The runner started with an empty dispatcher for independent migration, then a dedicated client with unprotected application steps for transaction, ownership, exclusion and seed controls. Corrected observer SQL for catalog casts and index aliases retained the expected rows and constraint assertions. Later single-omission controls demonstrate the effect of removing just one protection in an isolated test database. Hosted verification and independent review are tracked in the draft PR.

## Controls and gate scope

The checked-in [ERD render record](erd.json) binds the source and PNG hashes and records dimensions, renderer and browser. A different valid diagram PNG fails the artifact check. The T2 docs gate extends the existing T1 checker and renderer. The five integration suites follow the approved acceptance file matrix. Their longer files contain executable PostgreSQL cases for independent ownership, rollback, lock order and payload assertions.

The `omit-*.txt` captures deliberately drop one named constraint or one duration bound in a newly created test database. Each unchanged selected assertion fails. The lexical-order red reverses only the lock acquisition order in the local implementation. All sixteen barrier positions fail, and the unchanged sixteen pass when the approved order is restored. The future-table control uses test-only migration files with sentinel rows to exercise the down guard for later business tables.

## Named red and green captures

| Criterion | Red failures | Green passes |
| --- | ---: | ---: |
| DURATION-VALID | [1](DURATION-VALID-red.txt) | [1](DURATION-VALID-green.txt) |
| DURATION-SHORT | [1](DURATION-SHORT-red.txt) | [1](DURATION-SHORT-green.txt) |
| DURATION-FORGED | [1](DURATION-FORGED-red.txt) | [1](DURATION-FORGED-green.txt) |
| DURATION-NULL | [1](DURATION-NULL-red.txt) | [1](DURATION-NULL-green.txt) |
| DURATION-POSITIVE | [1](DURATION-POSITIVE-red.txt) | [1](DURATION-POSITIVE-green.txt) |
| DURATION-VERSION | [1](DURATION-VERSION-red.txt) | [1](DURATION-VERSION-green.txt) |
| DURATION-BOUNDS | [1](DURATION-BOUNDS-red.txt) | [1](DURATION-BOUNDS-green.txt) |
| DURATION-UNUSED-CORRECTION | [1](DURATION-UNUSED-CORRECTION-red.txt) | [1](DURATION-UNUSED-CORRECTION-green.txt) |
| DURATION-ELAPSED | [1](DURATION-ELAPSED-red.txt) | [1](DURATION-ELAPSED-green.txt) |
| DURING-DIRECT-WRITE | [1](DURING-DIRECT-WRITE-red.txt) | [1](DURING-DIRECT-WRITE-green.txt) |
| DURING-GENERATED | [1](DURING-GENERATED-red.txt) | [1](DURING-GENERATED-green.txt) |
| APPT-FINITE | [1](APPT-FINITE-red.txt) | [1](APPT-FINITE-green.txt) |
| APPT-INTERVAL | [1](APPT-INTERVAL-red.txt) | [1](APPT-INTERVAL-green.txt) |
| APPT-STATUS | [1](APPT-STATUS-red.txt) | [1](APPT-STATUS-green.txt) |
| TENANT-FK | [12](TENANT-FK-red.txt) | [12](TENANT-FK-green.txt) |
| REQUIRED-NULL | [46](REQUIRED-NULL-red.txt) | [46](REQUIRED-NULL-green.txt) |
| DEALERSHIP-FK | [5](DEALERSHIP-FK-red.txt) | [5](DEALERSHIP-FK-green.txt) |
| OUTBOX-SCHEMA | [1](OUTBOX-SCHEMA-red.txt) | [1](OUTBOX-SCHEMA-green.txt) |
| BAY-OVERLAP | [7](BAY-OVERLAP-red.txt) | [10](BAY-OVERLAP-green.txt) |
| TECH-OVERLAP | [7](TECH-OVERLAP-red.txt) | [10](TECH-OVERLAP-green.txt) |
| EXACT-DUPLICATE-ALLOCATION | [1](EXACT-DUPLICATE-ALLOCATION-red.txt) | [1](EXACT-DUPLICATE-ALLOCATION-green.txt) |
| DISTINCT-RESOURCES | [1](DISTINCT-RESOURCES-red.txt) | [1](DISTINCT-RESOURCES-green.txt) |
| EXCLUSION-WAIT-COMMIT | [3](EXCLUSION-WAIT-COMMIT-red.txt) | [3](EXCLUSION-WAIT-COMMIT-green.txt) |
| EXCLUSION-WAIT-ROLLBACK | [3](EXCLUSION-WAIT-ROLLBACK-red.txt) | [3](EXCLUSION-WAIT-ROLLBACK-green.txt) |
| SQL-ENTRY-POINTS | [2](SQL-ENTRY-POINTS-red.txt) | [2](SQL-ENTRY-POINTS-green.txt) |
| VEHICLE-OVERLAP | [7](VEHICLE-OVERLAP-red.txt) | [10](VEHICLE-OVERLAP-green.txt) |
| APPOINTMENT-OUTBOX-ROLLBACK | [1](APPOINTMENT-OUTBOX-ROLLBACK-red.txt) | [1](APPOINTMENT-OUTBOX-ROLLBACK-green.txt) |
| MIGRATION-OWNERSHIP-LOOPBACK | [2](MIGRATION-OWNERSHIP-LOOPBACK-red.txt) | [2](MIGRATION-OWNERSHIP-LOOPBACK-green.txt) |
| MIGRATION-OWNERSHIP-DATABASE | [2](MIGRATION-OWNERSHIP-DATABASE-red.txt) | [2](MIGRATION-OWNERSHIP-DATABASE-green.txt) |
| MIGRATION-OWNERSHIP-MARKER-MISSING | [2](MIGRATION-OWNERSHIP-MARKER-MISSING-red.txt) | [2](MIGRATION-OWNERSHIP-MARKER-MISSING-green.txt) |
| MIGRATION-OWNERSHIP-MARKER-MISMATCH | [2](MIGRATION-OWNERSHIP-MARKER-MISMATCH-red.txt) | [6](MIGRATION-OWNERSHIP-MARKER-MISMATCH-green.txt) |
| SEED-REFUSAL | [5](SEED-REFUSAL-red.txt) | [5](SEED-REFUSAL-green.txt) |
| MIGRATION-CYCLE | [1](MIGRATION-CYCLE-red.txt) | [1](MIGRATION-CYCLE-green.txt) |
| MIGRATION-LOCK | [1](MIGRATION-LOCK-red.txt) | [19](MIGRATION-LOCK-green.txt) |
| MIGRATION-DOWN-SAFETY | [1](MIGRATION-DOWN-SAFETY-red.txt) | [7](MIGRATION-DOWN-SAFETY-green.txt) |
| MIGRATION-CHECKSUM | [3](MIGRATION-CHECKSUM-red.txt) | [6](MIGRATION-CHECKSUM-green.txt) |
| MIGRATION-ROLLBACK | [1](MIGRATION-ROLLBACK-red.txt) | [3](MIGRATION-ROLLBACK-green.txt) |
| SEED-IDEMPOTENT | [1](SEED-IDEMPOTENT-red.txt) | [2](SEED-IDEMPOTENT-green.txt) |
| SEED-ROLLBACK | [1](SEED-ROLLBACK-red.txt) | [1](SEED-ROLLBACK-green.txt) |
| SCHEMA-RUNNER-INDEPENDENT | [1](SCHEMA-RUNNER-INDEPENDENT-red.txt) | [1](SCHEMA-RUNNER-INDEPENDENT-green.txt) |
