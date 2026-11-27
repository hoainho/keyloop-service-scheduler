#!/usr/bin/env bash
set -euo pipefail
[[ "${RUNNER_OS:?}/${RUNNER_ARCH:?}" == Linux/X64 ]]
kit=$(mktemp -d "${RUNNER_TEMP:?}/keyloop-ffmpeg.XXXXXXXX")
asset=ffmpeg-n8.1.3-41-ga8029b6528-linux64-gpl-shared-8.1
digest=fa01e2b8e3cbeef8f0a6fbee36a1fe48d17521e28af4a91d18f499cb79a3a1ce
url="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-25-12-41/$asset.tar.xz"
cd "$kit"
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
  --max-redirs 3 --connect-timeout 10 --max-time 90 --retry 1 --retry-max-time 100 \
  --max-filesize 72129212 "$url" --output bundle.tar.xz
if ! echo "$digest  bundle.tar.xz" | shasum -a 256 --check; then
  echo 'FFmpeg archive digest mismatch' >&2
  exit 1
fi
tar -xJf bundle.tar.xz --strip-components=1 "$asset/bin" "$asset/lib"
rm -- bundle.tar.xz
cat > ffmpeg <<'WRAPPER'
#!/bin/sh
kit=$(dirname "$0")
export LD_LIBRARY_PATH="$kit/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$kit/bin/${0##*/}" "$@"
WRAPPER
cp ffmpeg ffprobe
chmod 700 ffmpeg ffprobe
./ffmpeg -version | sed -n '1p'
./ffprobe -version | sed -n '1p'
./ffmpeg -nostdin -v error -f lavfi -i color=size=16x16:rate=1 -frames:v 1 -c:v libx264 -f null -
echo 'libx264 encoded one frame'
printf '%s\n' "$kit" >> "${GITHUB_PATH:?}"
