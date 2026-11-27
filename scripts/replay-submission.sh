#!/usr/bin/env bash
# Run in the repository root, with the native kit and pinned browser installed.
set -euo pipefail
out="$PWD/docs/evidence/features"
vitest=node_modules/.bin/vitest
case "${1:-}" in
  availability) KEYLOOP_T3_RECORD_TO="$out/availability.mp4" "$vitest" run test/integration/availability.test.ts -t AVAILABILITY-DEMO ;;
  race) KEYLOOP_T4_RECORD_TO="$out/race.mp4" "$vitest" run test/integration/booking-race.test.ts -t RACE-DEMO ;;
  cancel) KEYLOOP_T5_RECORD_DIR="$out" "$vitest" run test/integration/lifecycle-demo.test.ts -t 'live cancel' ;;
  booking|idempotency) KEYLOOP_T9_RECORD_DIR="$out" "$vitest" run test/integration/submission-demo.test.ts -t "authenticated $1" ;;
  swagger) KEYLOOP_T9_SWAGGER=1 KEYLOOP_CAPTURE_SWAGGER=1 bash scripts/demo.sh ;;
  observability) npm run build && node scripts/demo-observability.mjs --capture --video ;;
  *) echo 'select availability, booking, race, idempotency, cancel, swagger, or observability' >&2; exit 2 ;;
esac
