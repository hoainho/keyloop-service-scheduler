"""Local macOS owner checks. Run with python3 -B test_capture_terminal.py."""
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest

import capture_terminal


class NativeCaptureTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.clip = self.root / "probe.mp4"

    def invoke(self, **env):
        tape = self.root / "invalid.tape"
        tape.write_text("NotAnInstruction\n")
        return subprocess.run(
            [sys.executable, capture_terminal.__file__, tape, self.clip],
            env={**os.environ, **env}, cwd=self.root, capture_output=True, text=True,
        )

    def test_invalid_tape_preserves_real_vhs_failure(self):
        result = self.invoke()
        self.assertIn("Invalid command: NotAnInstruction", result.stdout + result.stderr)
        self.assertEqual(result.returncode, 1)
        self.assertIn("native macOS VHS v0.12.1", result.stdout.splitlines())
        self.assertFalse(self.clip.exists())

    def test_missing_kit_names_the_required_input(self):
        result = self.invoke(KEYLOOP_VHS_DIR="")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("KEYLOOP_VHS_DIR", result.stderr)
        self.assertFalse(self.clip.exists())

    def make_clip(self, seconds):
        # One frame with an explicit display duration keeps the boundary checks fast.
        subprocess.run([
            "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
            f"color=black:s=16x16:r=1/{seconds}", "-frames:v", "1", "-c:v", "libx264",
            str(self.clip),
        ], check=True)

    def test_duration_limit(self):
        self.make_clip(121)
        with self.assertRaisesRegex(ValueError, "120"):
            capture_terminal.check_clip(self.clip)

    def test_inclusive_byte_and_duration_limits(self):
        self.make_clip(120)
        pad = 8_000_000 - self.clip.stat().st_size
        with self.clip.open("ab") as f:
            f.write(struct.pack(">I4s", pad, b"free"))
            f.write(b"\x00" * (pad - 8))
        capture_terminal.check_clip(self.clip)
        with self.clip.open("ab") as f:
            f.write(b"\x00")
        with self.assertRaisesRegex(ValueError, "8000000"):
            capture_terminal.check_clip(self.clip)

    def test_full_decode_rejects_corrupt_video_with_readable_metadata(self):
        self.make_clip(1)
        data = bytearray(self.clip.read_bytes())
        start = data.index(b"mdat") + 4
        data[start:start + 4] = b"\xff" * 4  # Impossible H.264 NAL length.
        self.clip.write_bytes(data)
        with self.assertRaises(subprocess.CalledProcessError) as error:
            capture_terminal.check_clip(self.clip)
        self.assertEqual(Path(error.exception.cmd[0]).name, "ffmpeg")


if __name__ == "__main__":
    unittest.main(verbosity=2)
