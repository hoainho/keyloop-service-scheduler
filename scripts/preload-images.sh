#!/usr/bin/env bash
# --platform and --output alone acquire and load both approved images.
# Offline conversion accepts index.json and blobs/sha256/<hex> under --source.
set -euo pipefail
export LC_ALL=C COPYFILE_DISABLE=1
umask 077

fail() { echo "$*" >&2; exit 1; }
usage() {
  fail 'usage: preload-images.sh --platform PLATFORM --output NEW_DIRECTORY; or preload-images.sh --image postgres|ryuk --platform linux/arm64|linux/amd64 {--source DIR --output NEW_TAR | --verify-archive TAR}'
}

helper="$(cd "$(dirname "$0")" && pwd)/images/metadata.mjs"
image='' platform='' source_dir='' output='' archive=''
while (( $# )); do
  [[ $# -ge 2 && -n "$2" ]] || usage
  case "$1" in
    --image) [[ -z "$image" ]] || usage; image=$2 ;;
    --platform) [[ -z "$platform" ]] || usage; platform=$2 ;;
    --source) [[ -z "$source_dir" ]] || usage; source_dir=$2 ;;
    --output) [[ -z "$output" ]] || usage; output=$2 ;;
    --verify-archive) [[ -z "$archive" ]] || usage; archive=$2 ;;
    *) usage ;;
  esac
  shift 2
done

if [[ -z "$image$source_dir$archive" && -n "$platform" && -n "$output" ]]; then
  exec bash "$(dirname "$helper")/acquire.sh" "$platform" "$output"
fi

metadata() { node "$helper" "$1" "$image" "$platform"; }
config_name=$(metadata config-name)
if [[ -n "$archive" ]]; then
  [[ -z "$source_dir$output" && -f "$archive" ]] || usage
  [[ "$archive" = /* ]] || archive="$PWD/$archive"
  parent=$(cd -- "${TMPDIR:-/tmp}" && pwd)
else
  [[ -d "$source_dir" && -n "$output" ]] || usage
  source_dir=$(cd -- "$source_dir" && pwd)
  [[ "$output" = /* ]] || output="$PWD/$output"
  [[ ! -e "$output" && ! -L "$output" ]] || fail 'output already exists'
  parent=$(dirname "$output")
fi

scratch=$(mktemp -d "$parent/.preload.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cd -- "$scratch"

check_hash() {
  local actual
  actual=$(shasum -a 256 < "$1")
  [[ ${actual%% *} == "$2" ]] || fail "$3 mismatch"
}

if [[ -n "$archive" ]]; then
  # Read a stable copy and stream named members to stdout. Archive paths are
  # never extracted into the filesystem.
  cp "$archive" input.tar
  tar -tvf input.tar | awk 'substr($0,1,1) != "-" { exit 1 }' || fail 'archive entries must be regular files'
  tar -tf input.tar | sort > actual-members
  tar -xOf input.tar "$config_name" > config.json || fail 'missing config in archive entries'
  tar -xOf input.tar manifest.json > manifest.json || fail 'missing manifest in archive entries'
  metadata archive > plan
  sort members > expected-members
  cmp -s expected-members actual-members || fail 'archive entries mismatch'
  while read -r name diff; do
    tar -xOf input.tar "$name" > layer.tar
    check_hash layer.tar "$diff" 'diff ID'
  done < plan
else
  cp "$source_dir/index.json" index.json
  metadata index > selected
  read -r manifest_hex manifest_size < selected
  blobs="$source_dir/blobs/sha256"
  cp "$blobs/$manifest_hex" platform.json
  [[ $(wc -c < platform.json) -eq "$manifest_size" ]] || fail 'manifest size mismatch'
  cp "$blobs/${config_name%.json}" config.json
  metadata build > plan
  mv config.json "$config_name"
  while read -r name diff digest size format; do
    cp "$blobs/$digest" layer.blob
    check_hash layer.blob "$digest" 'layer digest'
    [[ $(wc -c < layer.blob) -eq "$size" ]] || fail 'layer size mismatch'
    if [[ "$format" == gzip ]]; then
      gzip -dc layer.blob > "$name"
    else
      mv layer.blob "$name"
    fi
    check_hash "$name" "$diff" 'diff ID'
  done < plan
  tar --format=ustar -cf result.tar -T members
  # Publish atomically without overwriting another invocation's result.
  link result.tar "$output"
fi
echo "verified $image $platform config sha256:${config_name%.json}"
