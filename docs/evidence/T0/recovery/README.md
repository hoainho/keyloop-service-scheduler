# T0-06 readiness after unstall

The unchanged named test passed 30/30 serial local runs. Under controlled scheduling delay, its original immediate-200 assertion failed at `test/integration/readiness.pg.test.ts:173:49`. Nho approved observing recovery for the existing 10 s window after unstall. The corrected test checks each response against the exact HTTP status and body and uses the same monotonic deadline throughout. Product source is byte-identical to T0. The test retains its stall latency checks and resource assertions.

## Reproduction

T0 base `93ffefcfcc2117e0461c9815cec45f069ad77e5b`, Node 22.22.3, npm 10.9.8, real PostgreSQL 16.15, local alternate image, Ryuk off. Clean inherited `npm ci && npm run verify` exited 0. All 117 tests, four security scanners and smoke passed. Earlier hosted green runs cover the official image and default Ryuk at their recorded heads.

Each baseline capture ran the following command in a fresh runner with a separate PostgreSQL fixture and owner label. [All 30 exits and timings](baseline-runs.csv) are recorded. The test body took 3,506–3,835 ms, median 3,567.5 ms. Each invocation reported zero leftovers.

```sh
export KEYLOOP_LOCAL_IMAGE_MODE=alternate-pg16 TESTCONTAINERS_RYUK_DISABLED=true
npm test -- test/integration/readiness.pg.test.ts -t 'T0-06 stalled DB fails readiness within 1,500 ms without leaking waiters, sockets or sessions'
```

The original T1 local full run at `64d6910650b27039488bf615661b6b8dc65c6a23` recorded 116/117, then 117/117 on an unchanged full retry. The failure line runs three times, including once before the first injected query stall. The log lacks the iteration, elapsed time, and acquisition or query phase. The isolated baseline's one-sided exact 95% upper bound is 9.50% per run assuming independent trials at that local failure rate. This estimate does not transfer to full-suite conditions.

## Controlled observations

Scratch instrumentation recorded monotonic probe origin, scheduled and actual expiry, acquisition/query completion, late events, proxy pairs and pool counts. On the second query-stall iteration, after the prior timeout destroyed its client, one cold acquisition was allowed to call `pool.connect()`. The control suspended only that test worker until just past its original deadline. Identical instrumentation and settings were used for the [old assertion](acquisition-red.txt) and [corrected assertion](acquisition-green.txt). Both captures ran from a scratch export of the recorded T0 base, accounting for the capture wrapper's unknown Git head.

| Condition | Observation |
| --- | --- |
| Full readiness test file, instrumented, ordinary timing | 5/5 passed. Cold acquisition took 13.05 ms. HTTP 200 arrived in 15.05 ms despite the preceding query's late rejection. |
| Defer old proxy-pair cleanup through the next response | Two pairs were still tracked when the fresh probe returned 200 in 13.83 ms. |
| Suspend one cold acquisition for half its budget | HTTP 200 in 265.71 ms, exit 0. |
| Suspend across 500 ms, original assertion | Three independent controls exited 1 at line 173. HTTP 503 in 508.08, 510.92 and 506.03 ms. The separate diagnostic follow-up returned 200 in 15.39, 15.24 and 16.04 ms. |
| Same suspension, corrected test | HTTP 503 in 510.47 ms, then 200 in 17.73 ms on the next observation, before the original recovery deadline. The whole named test exited 0 with zero leftovers. |

A load-induced missed acquisition deadline explains the controlled result. Actual scheduling or database latency during the historical failure remains unmeasured. Holding the old pair alone did not cause a failure in its control. The code change is confined to the test's post-unstall expectation.

## Predicate sensitivity

A scratch validator exercised the exact corrected predicate block and existing polling function with a fake monotonic clock. HTTP 502, an unsanitized 503 body, and a wrong 200 body each failed their own assertion. Persistent sanitized 503 failed the final required 200, and 200 at 10,001 ms failed the elapsed-time check. [All five intentional failures, exit 1](predicate-controls.txt).

## Comparable post-correction runs

The same named command passed 30/30 on clean test commit `2e0b646f716d3dc48915db0ce4ffb3bed5c860c9`, with one fresh PostgreSQL fixture per invocation. The observed failure rate was 0/30 before and 0/30 after. The deterministic control demonstrates the difference in behavior. Test duration after correction was 3,443–3,647 ms, median 3,519 ms. All 30 exits were zero, with distinct owner labels, zero leftovers and no interrupted attempts. Host memory pressure had returned to normal before starting each invocation. [All 30 post-correction exits and timings](corrected-runs.csv).
