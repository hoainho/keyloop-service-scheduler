#!/usr/bin/env bash
set -euo pipefail
# With no arguments, the test harness creates a private database and loopback listener.
if [[ $# == 0 ]]; then
  exec node_modules/.bin/vitest run test/integration/client-demo.test.ts
fi
[[ "$1" == --fixture && $# == 1 && "$API_URL" =~ ^http://127\.0\.0\.1:[0-9]+$ ]]
: "${DEMO_AUTHORIZATION:?short-lived local fixture bearer required}"
output=$(mktemp)
trap 'rm -f "$output"' EXIT
dealer=d1000000-0000-0000-0000-000000000001
service=51600000-0000-0000-0000-000000000060
booking='{"dealershipId":"d1000000-0000-0000-0000-000000000001","customerId":"c1100000-0000-0000-0000-000000000011","vehicleId":"e1100000-0000-0000-0000-000000000011","serviceTypeId":"51600000-0000-0000-0000-000000000060","startAt":"2099-12-01T09:00:00Z"}'
call() {
  local method=$1 path=$2 expected=$3 status
  shift 3
  status=$(printf 'header = "Authorization: %s"\n' "$credential" |
    curl -q --config - --silent --show-error --noproxy '*' --max-time 8 -X "$method" \
      -o "$output" -w '%{http_code}' "$API_URL$path" "$@")
  [[ "$status" == "$expected" ]] || { echo "$method ${path%%\?*} expected $expected, received $status" >&2; return 1; }
  printf '%s %s -> %s\n' "$method" "${path%%\?*}" "$status"
}
credential=$DEMO_AUTHORIZATION
call GET "/dealerships/$dealer/availability?serviceTypeId=$service&date=2099-12-01" 200
jq -e '.slots | length > 1' "$output" >/dev/null
call POST /appointments 201 -H 'Idempotency-Key: demo-book' -H 'Content-Type: application/json' -d "$booking"
id=$(jq -er .appointmentId "$output")
call POST /appointments 201 -H 'Idempotency-Key: demo-book' -H 'Content-Type: application/json' -d "$booking"
jq -e --arg id "$id" '.appointmentId==$id' "$output" >/dev/null
call POST /appointments 409 -H 'Idempotency-Key: demo-conflict' -H 'Content-Type: application/json' -d "$booking"
jq -e '.code=="vehicle_conflict" and (.alternatives|length)>0' "$output" >/dev/null
call GET /appointments 200
call GET "/appointments/$id" 200
call POST "/appointments/$id/reschedule" 200 -H 'Idempotency-Key: demo-move' -H 'Content-Type: application/json' -d "{\"dealershipId\":\"$dealer\",\"startAt\":\"2099-12-01T12:00:00Z\",\"expectedVersion\":1}"
jq -e '.version==2' "$output" >/dev/null
call POST "/appointments/$id/cancel" 200
jq -e '.status=="cancelled" and .version==3' "$output" >/dev/null
call GET '/appointments?dealershipId=d2000000-0000-0000-0000-000000000002' 403
call GET "/appointments/$service" 404
credential=
for ((i=1; i<=30; i++)); do call GET /appointments 401 > /dev/null; done
echo '30 unauthenticated requests -> 401'
call GET /appointments 429
jq -e '.code=="rate_limited"' "$output" >/dev/null
