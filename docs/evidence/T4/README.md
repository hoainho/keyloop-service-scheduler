# T4 booking evidence

T4 adds `POST /appointments` and migration `0002-idempotency` on T3 `a99bba84f318e399648a0d27dbccabd8ebda6c48`. A fresh install and full verification on that clean predecessor passed 338 tests. The three early T4 patches replayed unchanged. The project-scoped NanoBrain query, symbol and impact requests returned `workspace "keyloop-service-scheduler" not found`. The implementation used the pinned plan, ADRs 0004/0005, T2 migration and T3 code. [Inherited verification](inherited-t3.txt)

On clean integrated code and tests at `b341776902c21a965b198aebebda2eecc225d848`, `npm ci && npm run verify` passed all 380 tests in 48 files, all four security checks and server smoke. [Full author verification](full-verify.txt)

## Observed booking behavior

| Criterion | Experiment and result |
| --- | --- |
| Request boundary | Zod rejects extra, missing and mistyped fields. The typed seam normalizes the four UUIDs and explicit-zone whole-minute instant. Malformed JSON and duplicate headers return safe 400 problems. A single key containing a comma is valid. Invalid input and a tenant mismatch leave the application pool unopened. An invalid server-configured subject or dealer fails closed before checkout. [Trusted context red](trusted-scope-red.txt) · [Green](trusted-scope-green.txt) [Early red](request-red.txt) · [Canonicalization green](request-green.txt) · [Route red](integrated-red.txt) · [Route green](integrated-green.txt) |
| Key and replay | The four namespace columns are trusted dealership, trusted subject, operation and exact key. SHA-256 covers the UTF-8 JSON array `["book", customerId, vehicleId, dealershipId, serviceTypeId, startAt]` after normalization. Ten equal requests returned the same 201/body/Location. An unequal payload returned 409 with empty alternatives. A new listener replayed after the injected clock advanced. A separate test disconnected the client before releasing an outbox barrier, observed the committed rows and started a new server process. The replacement process returned the stored 201 and Location. [Restart control](restart-calendar-red.txt) · [Restored replay](restart-calendar-green.txt) A waiter booked after the first writer rolled back, and a failed capacity attempt later succeeded with the same key. Replay and key mismatch still worked when the scheduling table was made unreadable. [Field and tenant control](field-and-tenant-control-red.txt) · [Idempotency and concurrency](integrated-green.txt) · [Failure-path assertions](ordering-and-failures-green.txt) |
| Persisted booking and outbox | Separate SQL connections verified customer, vehicle, dealership, service, bay, technician and interval. The uppercase ID factory produced a lowercase appointment ID in the v1 event payload. An outbox CHECK failure rolled back the appointment and key. A later CHECK failure during receipt storage occurred after the event insertion trigger fired, and rolled back all three rows. [Premature commit control](receipt-and-admission-red.txt) · [Atomic rollback](receipt-and-admission-green.txt) One-pair contention over ten vehicles yielded one confirmed appointment, one event and one key. [HTTP/SQL receipt](integrated-green.txt) · [Live race](race.mp4) |
| Allocation and alternatives | Both oil/inspection request orders booked both vehicles using different technicians. UUID-only selection broke oil-first in both the HTTP and domain tests. A Lord Howe booking crossed the half-hour DST jump and retained exactly 60 elapsed minutes. [Scarce-skill control](allocation-red.txt) · [Restored selection](allocation-green.txt) · [Local date and duration](restart-calendar-green.txt) A vehicle conflict took precedence even with a free pair. The test committed another occupied interval after rollback and before a second real checkout began its read transaction. A PostgreSQL barrier ran only in read-only REPEATABLE READ. The offers excluded both occupied vehicle intervals. The seven-date empty scan returned 409 with an empty list. A stalled alternatives query returned 503 within the 1 s budget plus test tolerance. [PostgreSQL comparisons](integrated-green.txt) · [Deadline control](failure-controls-red.txt) · [Restored behavior](ordering-and-failures-green.txt) |
| Pressure isolation and retention | With six writers blocked in PostgreSQL, twenty more could queue without a checkout. Overflow returned 503 before the 2 s lock timeout. A reverse-order queue control failed the per-tenant FIFO test. [Queue control](receipt-and-admission-red.txt) · [FIFO](receipt-and-admission-green.txt) Reader and other-tenant requests progressed with two writers held for a single dealership. The 24 h expiry stayed fixed during replay. A prune run removed 500 expired keys while skipping a locked row, reported stale backlog, and preserved the active booking. The startup and hourly job drained on close. [Admission and prune red](maintenance-admission-red.txt) · [Green](maintenance-admission-green.txt) · [Migration cycle](migration-green.txt) |
| Error and retry budgets | A direct writer forced an actual 23P01, rollback and second reservation attempt. Trigger-injected 40P01 verified the three-attempt cap. Injected 40001 gave 503 on the first attempt. These two SQLSTATE injections exercise error handling. A saturated pool returned 503. Two slow statements exhausted the shared 4 s deadline and left no committed rows. The server startup sweep originally retained a second idle socket on an unmigrated database. It now retires its session. [Budget controls](failure-controls-red.txt) · [Green](ordering-and-failures-green.txt) · [Startup socket red](startup-socket-red.txt) · [Green](startup-socket-green.txt) |

## Transaction-order controls

The tests use a listening HTTP server, PostgreSQL session and transaction locks, and an observer that reads `pg_blocking_pids` and the actual waiting statement. Database sequences survive rollback and expose otherwise invisible insertion/reservation attempts. Each control changed production code temporarily. The same test command ran after restoration.

| Control | Compared results |
| --- | --- |
| Let the writer inherit a role default of REPEATABLE READ | [Red](ordering-rc-red.txt) · [Explicit RC](ordering-rc-green.txt) |
| Remove the dealership mutex | [Red](ordering-mutex-red.txt) · [Restored wait](ordering-mutex-green.txt) |
| Read occupancy before acquiring the mutex | [Red](ordering-late-read-red.txt) · [Post-lock read](ordering-late-read-green.txt) |
| Use FOR UPDATE, blocking an unrelated customer FK insert | [Red](ordering-fk-red.txt) · [FOR NO KEY UPDATE](ordering-fk-green.txt) |
| Disable the fresh transaction retry after an external writer collides | [Red](ordering-external-red.txt) · [Reclassified vehicle conflict](ordering-external-green.txt) |

## Reproduce

Use the repository's Node 22.22.3 and PostgreSQL integration setup. `npm run verify` runs the full suite, build, documentation and security gates, and server smoke. The local captures label the host-only alternate PostgreSQL 16.15 image with Ryuk off. The draft PR records the hosted official-image/default-Ryuk checks against its exact head.

The [tape](race.tape) runs [the demo client](../../../scripts/demo-booking-race.mjs) against ten fresh vehicles and one available pair. The script prints the actual HTTP statuses. The integration test then queries the committed row counts through a separate SQL connection. [Single-request control](demo-red.txt) · [Ten-request run](demo-green.txt) · [Native decode and row counts](live-race.txt)

With the [native VHS v0.12.1 kit](../../../tools/media/README.md) prepared, select a new MP4 filename in an existing private directory.

```sh
KEYLOOP_T4_RECORD_TO="$private_directory/race.mp4" \
  node_modules/.bin/vitest run test/integration/booking-race.test.ts -t RACE-DEMO
```

The recorded H.264 clip has 188 frames at 1280×740, lasts 7.52 s and occupies 48,407 bytes. A frame decoded at six seconds shows all ten HTTP statuses. MP4 SHA-256 `737b0956b6567f0c229eace1e940ca2891d3629a686995494302468113c85f3b`. Tape SHA-256 `8f703ebca602a7e728563dbf1d9d6a936463e0ccf1b43c24f1968a9f7de36de1`.

The synthetic subject and dealer are server configuration for this stage. Authentication, rescheduling, revision FKs and telemetry belong to later tasks. The stored Confirmed event is pending delivery. Independent review of this draft is a separate delivery gate.

## Early T0 checkpoint

The following checklist records the handoff before integration. This historical inventory predates the integrated verification above.

This early slice accepts the five string fields of an already-parsed booking and a single string key. `prepareBooking` accepts trusted dealership and subject as a separate argument. The returned body has lowercase UUIDs and a UTC whole-minute start in four-digit RFC3339 format. The namespace returns the canonical trusted dealership, exact subject, operation `book` and verbatim key as four separate values. The SHA-256 hex digest covers the UTF-8 JSON array `["book", customerId, vehicleId, dealershipId, serviceTypeId, startAt]` in that order. Booking creates a new object and has no expected version. A future reschedule needs its own operation, source appointment ID and expected version in addition to its canonical fields.

### Local evidence

- [Inherited preflight](inherited-green.txt) ran on clean T0 `93ffefc` with Node 22.22.3 and the labelled alternate PG16 mode.
- [Request red](request-red.txt) exercised a callable pass-through that returned the original fields and trusted scope and hashed the raw JSON object. Seven of eight tests failed on UUIDs, instants, keys, digest and scope.
- [Field and tenant control](field-and-tenant-control-red.txt) removed the vehicle from the digest and bypassed the tenant equality check. Three tests failed, including the distinct-payload test that passed against raw JSON.
- [Request green](request-green.txt) ran the same command with both controls restored. All eight tests passed. Test file SHA-256 throughout was `c4523444cf40f38ca2b1e8e06ed52a331355c5c1ccb36cc8ff1e31215037c051`.
- [Full verification](verify.txt) passed all 125 tests in 24 files, build, boundary and security checks, and the T0 smoke on the local alternate PG16 image with Ryuk off.

### Transport inventory at the early checkpoint

T0 has no direct Zod dependency. After rebasing on verified T3, connect its actual strict transport parser and problem mapper. Run these through the real route, with a checkout counter for all 400/403 cases.

- Accept exactly customerId, vehicleId, dealershipId, serviceTypeId and startAt. Reject absent fields, non-string values, null, arrays, malformed JSON and every extra property, including tenant, subject, operation, key, bayId, technicianId, expectedVersion and appointmentId. Reject unknown fields even when all required fields are valid.
- Require a single Idempotency-Key header. Test missing, repeated and non-string keys at the transport boundary. A single key may contain any printable ASCII character, including a comma. Distinguish duplicated headers before HTTP coalescing. Verify the parsed key against the 1–128 character bounds.
- Supply scope from the trusted fixture, later the verified JWT. A requested dealership mismatch gives 403 before admission, checkout or replay. Malformed input gives 400. Map the typed error codes to the T3 problem response and assert safe detail, instance and requestId. Exercise invalid UUID, invalid calendar date, offset-free input and sub-minute input with zero checkouts.

### Integration inventory at the early checkpoint

- [ ] Run the approved T2 migrations on PG16. Add the T4 key table through a new migration. Key by all four namespace columns. On a single client begin explicit READ COMMITTED, confirm tenant existence, reserve the key and resolve a racing committed row in a subsequent statement. An RR role default plus in-transaction `SHOW transaction_isolation` must still yield RC.
- [ ] Replay the original 201, Location and body before scheduling/time rechecks. Race ten equal requests for one appointment/event, change the hash for a 409 with empty alternatives, isolate subjects/tenants, and test a waiting creator after rollback. Reconnect after lost response. Replay lasts 24 h from creation, including after appointment changes. Test expired replacement before the tenant lock, bounded pruning with SKIP LOCKED (500 rows/batch, 2 s/run), and retention of active keys.
- [ ] Acquire the dealership mutex with `FOR NO KEY UPDATE` before reading authoritative occupancy. Use two clients, deterministic barriers and `pg_blocking_pids` to show the waiter sees the first commit with zero internal exclusion retries. Run the RC, mutex-removal and pre-lock occupancy controls. Prove an FK KEY SHARE insert progresses while the mutex is held and the FOR UPDATE control blocks.
- [ ] Recheck scoped catalog/ownership, injected time, hours, skills and whole-duration vehicle/resource occupancy after the lock. Vehicle conflict takes precedence. Use the T3 allocator for the lowest free bay UUID and least-flexible eligible tech, then tech UUID. Exercise scarce-skill allocation in both request orders and distinguish vehicle overlap from exhausted pairs.
- [ ] In one transaction persist appointment, one version-1 AppointmentConfirmed and scoped response. With an uppercase ID factory, assert exactly the returned canonical appointmentId in the v1 payload. Observe committed rows from a separate connection, force a failure between writes, and verify rollback of all three. Protect each bay, tech and vehicle exclusion against a direct SQL writer.
- [ ] Retry the entire transaction for external 23P01 or 40P01, at most three attempts within the 4 s mutation budget. Prove an external writer causes a fresh occupancy read after rollback. Admission/acquisition/lock timeout, unexpected 40001 or exhausted infrastructure budget gives 503. A ten-writer one-pair race with distinct keys/vehicles gives one 201 and nine slot conflicts.
- [ ] After capacity/vehicle rollback take a fresh read-only REPEATABLE READ snapshot. Change occupancy between rollback and scan. Return at most three nonoverlapping duration-grid alternatives across at most seven local dates, filtering known vehicle occupancy, with asOf/searchThrough. Completed empty scan returns an empty list. Failed/expired 1 s alternative scan returns 503.
- [ ] Exercise tenant then global admission before checkout (two writers per dealership, six globally, twenty queued process-wide, FIFO per tenant). Prove queued writers hold zero clients, another tenant and readers make progress, permits release on errors, overflow gives 503 with Retry-After, and lock timeout is capped at 2 s and by remaining budget. Keep readiness on its isolated pool.

Sources in Git are the T4 transaction/error contract at `746e1e3`, the approved T2 schema at `45cbf2d` and the existing pure allocator at `973f600`. At the early T0 checkpoint, PostgreSQL coverage came from the inherited T0 tests.
