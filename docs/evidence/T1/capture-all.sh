#!/usr/bin/env bash
# Re-creates every T1 red/green capture. Usage: T1_BASE_SHA=<verified T0 base> bash docs/evidence/T1/capture-all.sh
# Host-only: local runs use KEYLOOP_LOCAL_IMAGE_MODE=alternate-pg16 and TESTCONTAINERS_RYUK_DISABLED=true (process-local, never CI).
set -u
: "${T1_BASE_SHA:?set T1_BASE_SHA to the T0 base commit}"
export CAPTURE_BASE_SHA="$T1_BASE_SHA"
failures=0
E=docs/evidence/T1
echo "$T1_BASE_SHA" > "$E/base-sha.txt"
# Pre-create every capture the index links to, so the link rule can resolve them while the greens run.
for f in $(grep -o '](T1-[A-Za-z0-9-]*\.txt)' "$E/README.md" | tr -d '()]'); do touch "$E/$f"; done
CAP=scripts/capture.mjs; [ -f tools/delivery/capture.mjs ] && CAP=tools/delivery/capture.mjs
SEC=scripts/security; [ -d tools/delivery/security ] && SEC=tools/delivery/security
cap() {
  out="$1"; shift
  node "$CAP" "$E/$out" -- "$@" > /dev/null
  status=$?; expected=0
  [[ "$out" == *-red-* ]] && expected=1
  echo "$out exit $status (expected $expected)"
  if [ "$status" -ne "$expected" ]; then failures=1; fi
}
check=(node tools/delivery/check-docs.mjs T1)
render=(node tools/delivery/render-diagrams.mjs T1)
# Once package.json carries the agreed aliases, capture through them instead of the node commands.
if grep -q '"docs:check"' package.json; then check=(npm run docs:check -- T1); render=(npm run diagrams:render -- T1); fi

# T1-01/02/03/04 real-tree red: the unchanged checker against the base commit, which has no T1 documents.
base=$(mktemp -d)
git archive "$T1_BASE_SHA" | tar -x -C "$base"
mkdir -p "$base/tools/delivery" && cp tools/delivery/check-docs.mjs "$base/tools/delivery/"
cap T1-01-red-real-tree.txt bash -c "cd '$base' && node tools/delivery/check-docs.mjs T1"
rm -rf "$base"

# Sabotage reds: same checker, same validate(), one deliberate defect each, on the real T1 documents.
cap T1-01-red-missing-capacity.txt "${check[@]}" --fixture missing-capacity
cap T1-01-red-missing-tenancy-scope.txt "${check[@]}" --fixture missing-tenancy-scope
cap T1-01-red-capacity-without-arithmetic.txt "${check[@]}" --fixture capacity-without-arithmetic
cap T1-02-red-missing-adr.txt "${check[@]}" --fixture missing-adr
cap T1-02-red-adr-without-consequences.txt "${check[@]}" --fixture adr-without-consequences
cap T1-02-red-adr0005-without-tie-fixture.txt "${check[@]}" --fixture adr0005-without-tie-fixture
cap T1-02-red-adr0002-without-vehicle-constraint.txt "${check[@]}" --fixture adr0002-without-vehicle-constraint
cap T1-03-red-invalid-mermaid.txt "${render[@]}" --fixture unterminated-label
cap T1-03-red-missing-diagram-png.txt "${check[@]}" --fixture missing-diagram-png
cap T1-03-red-diagram-not-embedded.txt "${check[@]}" --fixture diagram-not-embedded
cap T1-04-red-broken-link.txt "${check[@]}" --fixture broken-link

# Greens: identical commands, unchanged checkers.
cap T1-03-green-render.txt "${render[@]}"
cap T1-green-docs-check.txt "${check[@]}"
cap T1-05-self-test.txt node tools/delivery/check-docs.mjs --self-test T1

# T1-06 child lockfile gate: the existing blocking audit and OSV wrappers on tools/delivery/package-lock.json.
# Red control: the Mermaid CLI version the early spike used (11.12.0) resolved fresh; green: the pinned child lock.
red=$(mktemp -d)
printf '{"name":"t1-red","private":true,"dependencies":{"@mermaid-js/mermaid-cli":"11.12.0"}}\n' > "$red/package.json"
(cd "$red" && npm install --package-lock-only --ignore-scripts > /dev/null 2>&1)
cap T1-06-red-audit-spike-pin.txt node "$SEC/audit.mjs" --target "$red"
cap T1-06-red-osv-spike-pin.txt node "$SEC/osv.mjs" --target "$red"
rm -rf "$red"
cap T1-06-green-audit.txt node "$SEC/audit.mjs" --target tools/delivery
cap T1-06-green-osv.txt node "$SEC/osv.mjs" --target tools/delivery
exit "$failures"
