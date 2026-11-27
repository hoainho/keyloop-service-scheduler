# Submission evidence

## Reviewer commands

The marked command under the [review path](../../../README.md#reviewers-5-minute-path) runs against a fresh uniquely labelled Compose fixture. The bearer and RSA signing key are short-lived and stay out of the transcript. [Quickstart output](quickstart.txt)

The documentation and clip controls rejected a broken file, missing anchor, missing AI narrative, missing evidence counters, substituted command, 8,000,001-byte file and valid 121-second video. Two integration controls exercised booking and idempotent replay through the live authenticated API. [Failing assertions](submission-red.txt) · [Same assertions passing](submission-green.txt)

## Feature playback

Record in a disposable checkout with the [pinned native macOS kit](../../../tools/media/README.md) and the [pinned local Playwright kit](../../api/curl-examples.md#replay-the-swagger-recording-locally). Install Node 22.22.3 dependencies with `npm ci`. Use `bash scripts/replay-submission.sh FEATURE` for the native recordings and observability. The capture tool publishes native clips to a new pathname. Move the existing feature file aside in the disposable checkout before replaying it. Recordings use synthetic vehicles, customers, resource IDs and a local signed bearer.

| Feature | Clip | Source and independent checks |
| --- | --- | --- |
| Availability | [Terminal](../features/availability.mp4) | [Tape](../T3/availability.tape) · [Fresh authenticated HTTP run](record-availability.txt) |
| Booking | [Terminal](../features/booking.mp4) | [Tape](../features/booking.tape) · [Create, read, SQL cardinalities](record-booking.txt) |
| Race | [Terminal](../features/race.mp4) | [Tape](../T4/race.tape) · [Ten real callers and one committed event](record-race.txt) |
| Idempotency | [Terminal](../features/idempotency.mp4) | [Tape](../features/idempotency.tape) · [Repeated POST and SQL cardinalities](record-idempotency.txt) |
| Cancellation | [Terminal](../features/cancel.mp4) | [Tape](../T5/cancel.tape) · [Cancel, rebook and revision check](record-cancel.txt) |
| Swagger | [Browser](../features/swagger.webm) | Fresh authenticated browser execution of GET /appointments with a 200 response and the cancelled row. [Capture script](../../../tools/media/capture-swagger.mjs) · [Receipt](record-swagger.txt) |
| Observability | [Browser](../features/observability.webm) | [Pinned Playwright capture](../../../tools/media/capture-observability.mjs) · [Grafana, Jaeger and live metric assertions](record-observability.txt) |

The five native recordings and observability browser recording were prepared against provisional T8 `b2c5288` using the submission playback scripts. The [owner script](../../video-script.md) is for the separate 5–10 minute submission walkthrough.

## Additional proofs

The original real-image checkpoint records official PostgreSQL and Ryuk downloads, two arm64 archive loads, ordered rootfs comparisons, default Ryuk and SQL, and preservation of existing Docker resources. Both digest-qualified references predated the loads. [Host proof](real-preload-handoff.md)

The workload and percentiles refer to `96f59d6`. The runtime-domain result is 110 killed, seven survived and zero timed out. The ten SQL omission controls exercise different behavior. [T8 measurements](../T8/README.md)

## Integrated release input

The exact released T8 input was `b2c5288ef0b498a8ab80f5856eee4d2cf9b28ad0`. Its detached clean `npm ci && npm run verify` passed 430/430 on the default images. An earlier invocation inherited my external capture-root override, which invalidated the capture-boundary test. The clean rerun used the normal repository-owned reports directory. [Earlier failed invocation](inherited-capture-env-error.txt) · [Clean baseline](t9-inherited.txt)

On the rebased T9 worktree the historical deferral check first rejected the implemented paths. Its T0 fixtures remain enforced; the T9 gate also checks implementation paths, the historical deferral receipt and a hosted acquisition/startup job. The integrated arm64 run fetched, verified and loaded the two official images and exercised the default Ryuk path. The earlier cached digest references remain a limitation of this host. [Transition red](transition-red.txt) · [Green](transition-green.txt) · [Fixture suite](integrated-unit.txt) · [Corrupt archive](integrated-corrupt.txt) · [Acquisition](integrated-load.txt) · [SQL and cleanup](integrated-sql.txt)

The capture review sampled a frame from each file and fully decoded all seven. The availability terminal contains a macOS shell job-control diagnostic before the successful HTTP output. The native test verified the open grid, occupied technician and closed day. [Decoded durations](submission-check.txt)
