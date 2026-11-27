#!/usr/bin/env bash
# Keep the terminal focused on results from this invocation. pipefail propagates the tested command.
set -euo pipefail
case "${1:-}" in
  load)
    printf '%s\n' 'Fresh two-tenant fixture, 20 availability GET/s and 5 new bookings/s for 30 seconds.'
    npm run load:local -- --local-fixture --warmup-only 2>&1 |
      awk '/^k6 v|^k6 warm exit|http_req_duration[.]|get_ok[.]|new_bookings[.]|slot_conflicts[.]|dropped_iterations[.]|^Durable rows|^  (bookings|events|receipts|overlapping_pairs):|^Owned cleanup/ {print; fflush()}'
    printf '%s\n' 'Load replay completed'
    ;;
  db-down)
    printf '%s\n' 'Stop PostgreSQL, check authenticated HTTP responses, restart and check durable rows.'
    CI=1 NO_COLOR=1 node_modules/.bin/vitest run test/integration/resilience.test.ts -t OUTAGE 2>&1 |
      awk '/^\/(healthz|readyz|dealerships|appointments)|Test Files|Tests  / {print; fflush()}'
    printf '%s\n' 'Outage and recovery assertions passed'
    ;;
  *) exit 2 ;;
esac
