# Record a terminal clip on macOS

Run this owner tool locally for T3–T9. Use Apple Silicon macOS with Python 3.11+, Google Chrome in `/Applications`, and `ffmpeg` and `ffprobe` on PATH. The verified host used macOS 27.0.1 and FFmpeg/ffprobe 7.0.2. Hosted CI runs independently.

## Record

Set `KEYLOOP_VHS_DIR` to the absolute path of the prepared kit below. From the checkout, record a trusted tape to a new MP4 in an existing directory. The capture header reads exactly `native macOS VHS v0.12.1`.

```sh
python3 tools/media/capture_terminal.py path/to/demo.tape path/to/availability.mp4
```

Omit `Output` from the tape. The tool supplies the MP4 filename and runs VHS in a private working directory with a fresh profile and cache. It copies VHS and ttyd into that directory, checks the copies against the pinned SHA-256 digests, sets owner-only executable permissions and launches those copies. Tape commands can use `$KEYLOOP_PROJECT_ROOT` to find versioned demo scripts and `$API_URL` for an explicitly supplied local fixture endpoint. Use artificial data. The tool returns the VHS exit status on render failure. It publishes the requested file after ffprobe measures a positive duration of at most 120 seconds, its size is at most 8,000,000 bytes, and FFmpeg decodes the entire video stream. The receipt includes the clip SHA-256.

## Prepare the kit once

Choose an owner-private directory outside Git for the kit and a separate directory containing the seven archives named in [native-macos.sha256](native-macos.sha256). From the official VHS v0.12.1 release, save `vhs_0.12.1_Darwin_arm64.tar.gz` as `vhs.tar.gz`. [Upstream release](https://github.com/charmbracelet/vhs/releases/tag/v0.12.1)

The other six pins are Homebrew arm64 Golden Gate bottles for ttyd 1.7.7_15, libwebsockets 5.1.0, openssl@4 4.1.0, libevent 2.1.13_1, json-c 0.19 and libuv 1.53.0. For any missing bottle, fetch its immutable blob from `https://ghcr.io/v2/homebrew/core/NAME/blobs/sha256:DIGEST`. Use the package name `openssl/4` for openssl@4. For example, in the archives directory:

```sh
(
  set -eu
  name=ttyd
  digest=c12c23ab10ea0ca8de625359fba6964aed32f2c67b3794459a68e83984dd106f
  curl -qfsS --max-time 20 "https://ghcr.io/token?service=ghcr.io&scope=repository:homebrew/core/$name:pull" |
    python3 -c 'import json,sys; print("Authorization: Bearer " + json.load(sys.stdin)["token"])' |
    curl -qfsSL --proto '=https' --proto-redir '=https' --max-time 120 -H @- \
      "https://ghcr.io/v2/homebrew/core/$name/blobs/sha256:$digest" -o ttyd.tar.gz
)
```

From the checkout, with `archives` and `KEYLOOP_VHS_DIR` set to absolute paths and the kit directory new:

```sh
(
  set -eu
  umask 077
  pins="$PWD/tools/media/native-macos.sha256"
  cd "$archives"
  shasum -a 256 -c "$pins"
  mkdir -p "$KEYLOOP_VHS_DIR"/{bin,lib,bottles}
  tar -xOzf vhs.tar.gz vhs_0.12.1_Darwin_arm64/vhs > "$KEYLOOP_VHS_DIR/bin/vhs"
  tar -xOzf ttyd.tar.gz ttyd/1.7.7_15/bin/ttyd > "$KEYLOOP_VHS_DIR/bin/ttyd"
  chmod 700 "$KEYLOOP_VHS_DIR/bin/"{vhs,ttyd}
  for pkg in libwebsockets openssl@4 libevent json-c libuv; do
    tar -xzf "$pkg.tar.gz" -C "$KEYLOOP_VHS_DIR/bottles"
    ln -s "$KEYLOOP_VHS_DIR/bottles/$pkg/"*/lib/*.dylib "$KEYLOOP_VHS_DIR/lib/"
  done
)
export KEYLOOP_VHS_DIR
python3 -B tools/media/test_capture_terminal.py
```

The tool checks both executable hashes. Its private ttyd wrapper sets `DYLD_LIBRARY_PATH` for the macOS loader and `LD_LIBRARY_PATH` for libwebsockets to find its evlib_uv plugin. Keep the extracted bottles in place for the kit symlinks.
