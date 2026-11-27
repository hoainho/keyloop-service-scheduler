# Run the tenant API

From the repository root with Node 22.22.3, Docker, curl and jq available, run the walkthrough. It starts a fresh PostgreSQL fixture on a random port, signs a five-minute synthetic token and checks every response. It books, replays the receipt, checks a conflict with alternatives, moves and cancels the appointment, and exercises 401, 403, 404 and 429.

```sh
npm ci
bash scripts/demo.sh
```

## Start an interactive local instance

Run the following on the development machine. The first command after installation creates a new ignored, owner-readable private key and refuses to overwrite an existing key. On subsequent starts reuse the same local key or run the isolated walkthrough above.

```sh
node scripts/local-token.mjs init
export JWT_PUBLIC_KEY="$(node scripts/local-token.mjs public)"
export JWT_ISSUER=keyloop-local-demo JWT_AUDIENCE=keyloop-scheduler
export DATABASE_URL='postgres://keyloop:keyloop-local-dev@127.0.0.1:55442/keyloop'
make db-up
npm run db:up
npm run db:seed
make run
```

In a second terminal in the repository, mint a new token each time the five-minute lease expires. The service uses the public key, issuer and audience from its own environment. With those variables absent, health and readiness stay available and tenant calls receive 401. The signing key is only used by the explicit local CLI.

```sh
export KEYLOOP_DEMO_TOKEN="$(node scripts/local-token.mjs token)"
base=http://127.0.0.1:3000
dealer=d1000000-0000-0000-0000-000000000001
service=51600000-0000-0000-0000-000000000060
api() {
  printf 'header = "Authorization: Bearer %s"\n' "$KEYLOOP_DEMO_TOKEN" |
    curl -q --config - --noproxy '*' -sS "$@"
}
api "$base/docs/json" | jq '.info, (.paths | keys)'
api "$base/dealerships/$dealer/availability?date=2099-12-01&serviceTypeId=$service"
api "$base/appointments"
curl -sS -i "$base/appointments"                         # 401
api -i "$base/appointments?dealershipId=d2000000-0000-0000-0000-000000000002" # 403
api -i "$base/appointments/$service"                      # 404
```

Use the executable curl calls in [demo.sh](../../scripts/demo.sh) for the full lifecycle, or launch an HTTP client that inherits the token environment and open [requests.http](../../requests.http). Swagger UI lives at `/docs/`. Supply the same Authorization header for the loopback origin, including the page and its assets. The API limits each verified dealership and subject to 60 requests per minute per service process. Missing and invalid credentials share 30 requests per minute per socket IP. A 429 carries the remaining window in seconds in `Retry-After`.

Each process admits at most 4,096 authenticated dealership/subject keys and independently 4,096 unauthenticated socket IPs per fixed minute (8,192 counters total). A full partition rejects new identities with the same 429 problem and `Retry-After` until the next minute; it never evicts established counters or borrows the other partition. Existing identities retain their 60/30 quotas, and public probes use neither partition. The fixed authenticated capacity leaves over 40× headroom for the approved T8 workload's 100 token identities; no deployment setting changes this bound.

Cancel accepts no body. An unexpected body with the matching dealership returns 400 `invalid_request`; an explicit conflicting dealership is rejected first with the documented 403 `tenant_mismatch`, without an application pool checkout.

## Replay the Swagger recording locally

Install the approved media kit inside the ignored project cache. The test opens a fresh fixture, drives Swagger UI's **Try it out**, checks the real HTTP response and writes the overview, response image and recording under `docs/evidence/T6/`.

```sh
npm install --prefix .tools/browser --save-exact playwright@1.56.1
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/browser/browsers"
.tools/browser/node_modules/.bin/playwright install chromium ffmpeg
KEYLOOP_CAPTURE_SWAGGER=1 bash scripts/demo.sh
```
