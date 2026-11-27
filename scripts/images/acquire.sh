#!/usr/bin/env bash
# Invoked by preload-images.sh. Verified source and archives stay private until publication.
set +x
set -euo pipefail
umask 077
export LC_ALL=C
here=$(cd -- "$(dirname "$0")" && pwd)
platform=$1
output=$2
case "$platform" in linux/arm64|linux/amd64) ;; *) echo 'unsupported platform' >&2; exit 1;; esac
[[ "$output" = /* ]] || output="$PWD/$output"
mkdir -p -- "$(dirname "$output")"
mkdir -- "$output" || { echo 'output must be a new directory' >&2; exit 1; }
stage=''
cleanup() {
  if [[ -n "$stage" ]]; then rm -rf -- "$stage"; fi
  # rmdir only removes this invocation's newly reserved directory if still empty.
  if [[ ! -f "$output/proof.json" ]]; then rmdir -- "$output" 2>/dev/null || :; fi
}
trap cleanup EXIT
stage=$(mktemp -d "$output/.acquire.XXXXXXXX")
trap 'exit 130' INT
trap 'exit 143' TERM

# At most ten minutes for all network requests, including redirects. Use only TLS.
# The header is sent over stdin and curl strips it on cross-origin redirects.
SECONDS=0
download() {
  local remaining=$((600 - SECONDS))
  (( remaining > 0 )) || { echo 'download deadline exceeded' >&2; return 1; }
  (( remaining <= 120 )) || remaining=120
  curl -q --fail --silent --show-error --proto '=https' --proto-redir '=https' \
    --connect-timeout 10 --max-time "$remaining" --max-redirs 5 --location \
    --max-filesize "$1" "${@:2}"
}
accept='Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json'

for image in postgres ryuk; do
  mkdir -p "$stage/$image/blobs/sha256"
  cd "$stage/$image"
  metadata() { node "$here/metadata.mjs" "$1" "$image" "$platform"; }
  metadata coordinates > coordinates
  read -r repo index < coordinates
  registry="https://registry-1.docker.io/v2/$repo"
  token=$(download 65536 "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$repo:pull" |
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      try {
        const { token } = JSON.parse(readFileSync(0, "utf8"));
        if (!token || typeof token !== "string" || /[^A-Za-z0-9._~-]/.test(token)) throw Error();
        process.stdout.write(token);
      } catch {
        console.error("invalid registry token response");
        process.exitCode = 1;
      }
    ')
  fetch_object() {
    echo "fetch $repo $1"
    if ! printf 'Authorization: Bearer %s\n' "$token" |
      download "$2" --header @- --header "$accept" "$registry/$1" > "$3"; then
      echo "download failed: $repo $1" >&2
      return 1
    fi
  }
  fetch_object "manifests/$index" 4194304 index.json
  metadata index > selected
  read -r manifest size < selected
  fetch_object "manifests/sha256:$manifest" "$size" platform.json
  metadata downloads > downloads
  link platform.json "blobs/sha256/$manifest"
  while read -r digest size; do
    fetch_object "blobs/sha256:$digest" "$size" "blobs/sha256/$digest"
  done < downloads
  unset token
  bash "$here/../preload-images.sh" --image "$image" --platform "$platform" --source "$PWD" --output "$stage/$image.tar"
done

cd "$stage"
node "$here/load-images.mjs" "$platform"
for file in postgres.tar ryuk.tar proof.json; do link "$file" "$output/$file"; done
