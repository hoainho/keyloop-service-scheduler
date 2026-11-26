# T2 evidence

Read the [schema and migration guide](../../design/T2.md) and [approval record](schema-approval.md). The [preflight](preflight.txt) ran `npm ci && npm run verify` on clean T1 `9de071269192bd421bd9a95e38c127648d4ecc97`, using Node 22.22.3, the local alternate PostgreSQL 16.15 image and Ryuk off. All 100 inherited tests passed and the command exited 0. This run preceded the coordinator’s hold on the inherited Compose cleanup path.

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
