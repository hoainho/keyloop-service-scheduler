"""Record a trusted VHS tape on macOS and publish a validated MP4 to a new path."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile


def fingerprint(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_clip(path):
    size = path.stat().st_size
    if not 0 < size <= 8_000_000:
        raise ValueError(f"clip must be 1..8000000 bytes, got {size}")
    metadata = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=codec_name,width,height:format=duration", "-of", "json", path,
    ]))
    if not metadata["streams"]:
        raise ValueError("clip has no video stream")
    seconds = float(metadata["format"].get("duration", "nan"))
    if not 0 < seconds <= 120:
        raise ValueError(f"clip must be positive and at most 120 seconds, got {seconds}")
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-abort_on", "empty_output",
        "-i", path, "-map", "0:v:0", "-f", "null", "-",
    ], check=True)
    return seconds, size, metadata["streams"][0]


def capture(tape, output):
    if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise ValueError("this tool requires native Apple Silicon macOS")
    if not os.environ.get("KEYLOOP_VHS_DIR"):
        raise ValueError("set KEYLOOP_VHS_DIR to the prepared directory in tools/media/README.md")
    kit = Path(os.environ["KEYLOOP_VHS_DIR"]).resolve(strict=True)
    if not (kit / "lib/libwebsockets-evlib_uv.dylib").is_file():
        raise ValueError("restore the libwebsockets evlib_uv plugin in KEYLOOP_VHS_DIR/lib")
    for name in ("ffmpeg", "ffprobe"):
        if not shutil.which(name):
            raise ValueError(f"{name} is required on PATH")
    if not Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome").is_file():
        raise ValueError("the verified native recipe requires Google Chrome in /Applications")
    tape = tape.resolve(strict=True)
    if output.suffix != ".mp4" or output.exists():
        raise ValueError("choose a new output path with an .mp4 extension")

    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix=".vhs-", dir=output.parent) as tmp:
        work = Path(tmp).resolve()
        for directory in ("profile", "tmp", "config", "cache"):
            (work / directory).mkdir()
        # Verify the private copies used for this invocation, including the ttyd shim's target.
        private_bin = work / "bin"
        private_bin.mkdir()
        for name, digest in [
            ("vhs", "e0a58e181bda922dd0461079017bbedfd4da71ae8d49a2cee140b4eb75a7d37e"),
            ("ttyd", "17c0bf24ed4d7185f478736f9c9ab936bd02e3f9fcf2405a1f14c60014d4da02"),
        ]:
            binary = private_bin / name
            shutil.copyfile(kit / "bin" / name, binary)
            if fingerprint(binary) != digest:
                raise ValueError(f"incorrect {name} in KEYLOOP_VHS_DIR/bin (see owner recipe)")
            binary.chmod(0o700)
        shim = work / "ttyd"
        shim.write_text('#!/bin/sh\nexport DYLD_LIBRARY_PATH="$KEYLOOP_VHS_DIR/lib"\n'
                        'export LD_LIBRARY_PATH="$KEYLOOP_VHS_DIR/lib"\n'
                        'exec "$KEYLOOP_CAPTURE_BIN/ttyd" "$@"\n')
        shim.chmod(0o700)
        env = {
            "PATH": f"{work}:{os.environ['PATH']}", "KEYLOOP_VHS_DIR": str(kit),
            "HOME": str(work / "profile"), "TMPDIR": str(work / "tmp"),
            "XDG_CONFIG_HOME": str(work / "config"), "XDG_CACHE_HOME": str(work / "cache"),
            "LANG": "en_US.UTF-8", "TERM": "xterm-256color",
            "KEYLOOP_CAPTURE_BIN": str(private_bin),
            "KEYLOOP_PROJECT_ROOT": str(Path(__file__).resolve().parents[2]),
        }
        if "API_URL" in os.environ:
            env["API_URL"] = os.environ["API_URL"]
        if "DEMO_AUTHORIZATION" in os.environ:
            env["DEMO_AUTHORIZATION"] = os.environ["DEMO_AUTHORIZATION"]
        print("native macOS VHS v0.12.1", flush=True)
        subprocess.run([shim, "--version"], env=env, cwd=work, check=True)
        subprocess.run([private_bin / "vhs", "-o", "capture.mp4", tape], env=env, cwd=work, check=True)
        clip = work / "capture.mp4"
        seconds, size, stream = check_clip(clip)
        digest = fingerprint(clip)
        os.link(clip, output)  # Atomically publish only to an unused name on the same volume.
        print(f"full decode passed: {stream['codec_name']} {stream['width']}x{stream['height']}, "
              f"{seconds:.6f} seconds, {size} bytes, sha256 {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tape", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        capture(args.tape, args.output)
    except subprocess.CalledProcessError as error:
        print(f"{Path(error.cmd[0]).name} exited {error.returncode}", file=sys.stderr)
        sys.exit(error.returncode if error.returncode >= 0 else 128 - error.returncode)
    except (ValueError, OSError) as error:
        sys.exit(str(error))
