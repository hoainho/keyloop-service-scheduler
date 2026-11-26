#!/usr/bin/env bash
# Run from the repository root with the delivery dependencies installed.
set -eu -o pipefail
repo=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
e=docs/evidence/T1
base=da17e53de37ed05d78da09fc12c4504db1e692cc
git clone -q --local . "$tmp/tree"
cd "$tmp/tree"
cp -R "$repo/docs/." docs/
cp "$repo"/tools/delivery/{check-docs,render-diagrams}.mjs tools/delivery/
ln -s "$repo/tools/delivery/node_modules" tools/delivery/node_modules
bad=0
assert() {
  if "$@"; then echo "PASS $*"; else echo "FAIL $*"; bad=1; fi
}
run() {
  status=0
  "$@" > "$tmp/output" 2>&1 || status=$?
  echo "exit $status: $*"
}

# Stop downstream capture/scanner commands in this isolated copy. Any call
# after failed archive setup is itself a failure, regardless of its exit code.
mkdir "$tmp/stubs"
for cmd in node npm; do
  printf '#!/bin/sh\necho invoked >> "$CALLS"\nexit 1\n' > "$tmp/stubs/$cmd"
  chmod +x "$tmp/stubs/$cmd"
done
export CALLS="$tmp/calls"
capture() { PATH="$tmp/stubs:$PATH" T1_BASE_SHA="$1" bash "$e/capture-all.sh"; }
proof="$e/T1-08-clean-render-da17e53.txt"
mv "$proof" "$tmp/proof"
for fault in invalid-ref failed-extraction; do
  ref=not-a-keyloop-commit
  if [[ $fault == failed-extraction ]]; then
    printf '#!/bin/sh\nexit 47\n' > "$tmp/stubs/tar"
    chmod +x "$tmp/stubs/tar"
    ref=$base
  fi
  cp "$e/base-sha.txt" "$tmp/base-before"
  rm -f "$CALLS"
  run capture "$ref"
  assert test "$status" -ne 0
  assert cmp -s "$tmp/base-before" "$e/base-sha.txt"
  assert test ! -e "$CALLS"
  assert test ! -e "$proof"
  rm -f "$proof"
done
rm "$tmp/stubs/tar"
run capture "$base"
assert test ! -e "$proof"
rm -f "$proof"
run node tools/delivery/check-docs.mjs T1
assert test "$status" -eq 1
assert grep -q "T1-LINK:.*missing $proof" "$tmp/output"
: > "$proof"
run node tools/delivery/check-docs.mjs T1
assert test "$status" -eq 1
assert grep -q "T1-.*empty $proof" "$tmp/output"
mv "$tmp/proof" "$proof"
sed 's/^!\(\[Booking sequence\]\)/\1/' docs/system-design.md > "$tmp/link.md"
cp "$tmp/link.md" docs/system-design.md
run node tools/delivery/check-docs.mjs T1
assert test "$status" -eq 1
assert grep -q 'T1-DIAGRAM-booking-sequence:.*does not embed' "$tmp/output"
cp "$repo/docs/system-design.md" docs/
for entry in check-docs render-diagrams; do
  run node "tools/delivery/$entry.mjs" T1 --fixture
  assert test "$status" -eq 2
  assert grep -q '^usage:' "$tmp/output"
done
cd "$tmp"
mv tree 'space checkout'
cd 'space checkout'
run npm run docs:check -- T1
assert test "$status" -eq 0
run npm run diagrams:render -- T1 --out reports/diagrams
cat "$tmp/output"
assert test "$status" -eq 0
for name in booking-sequence container context; do assert test -s "reports/diagrams/$name.png"; done
exit "$bad"
