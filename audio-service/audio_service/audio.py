"""ffmpeg and Demucs command wrappers.

Everything here shells out: ffmpeg for format work, Demucs for stem separation.
No audio library is imported, so these run on any Python 3.10+.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

SAMPLE_RATE = 44100


class AudioError(RuntimeError):
    """A media command failed or produced nothing."""


AUDIO_SUFFIXES = {".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".flac", ".webm"}


def safe_suffix(filename: str | None) -> str:
    """The extension an upload is saved under: an audio one, or .mp3.

    ffmpeg picks its reader partly by extension, and a playlist-type file
    (.m3u8, .txt, .ffconcat) can make it read other files on this machine.
    """
    suffix = Path(filename or "").suffix.lower()
    return suffix if suffix in AUDIO_SUFFIXES else ".mp3"


def _nice_preexec():  # pragma: no cover - posix only
    """Long jobs at nice 19 so the WhatsApp bot keeps priority on a 1-core box."""
    if os.name != "posix":
        return None

    def _lower() -> None:
        try:
            os.nice(19)
        except OSError:
            pass

    return _lower


def _run(cmd: list[str], *, nice: bool = False, timeout: int | None = None) -> None:
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            preexec_fn=_nice_preexec() if nice else None,
        )
    except FileNotFoundError as exc:
        raise AudioError(f"command not found: {cmd[0]}") from exc
    except subprocess.TimeoutExpired as exc:
        raise AudioError(f"command timed out after {timeout}s: {cmd[0]}") from exc
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip().splitlines()[-5:]
        raise AudioError(f"{cmd[0]} exited {proc.returncode}: {' | '.join(tail)}")


def normalise(ffmpeg: str, src: Path, dst: Path) -> Path:
    """Decode anything WhatsApp sends into one predictable PCM format."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(src),
            "-vn",
            "-ac",
            "2",
            "-ar",
            str(SAMPLE_RATE),
            "-c:a",
            "pcm_s16le",
            str(dst),
        ]
    )
    _require(dst, "normalise")
    return dst


def separate_stems(
    src: Path,
    out_dir: Path,
    *,
    model: str = "htdemucs",
    device: str = "cpu",
    python: str = "",
) -> tuple[Path, Path]:
    """Run Demucs in two-stem mode and return (vocals, instrumental)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    interpreter = python or sys.executable
    _run(
        [
            interpreter,
            "-m",
            "demucs.separate",
            "-n",
            model,
            "-d",
            device,
            "--two-stems=vocals",
            "-j",
            "1",
            "-o",
            str(out_dir),
            str(src),
        ],
        nice=True,
    )
    stem_dir = out_dir / model / src.stem
    vocals = stem_dir / "vocals.wav"
    instrumental = stem_dir / "no_vocals.wav"
    _require(vocals, "separation (vocals)")
    _require(instrumental, "separation (instrumental)")
    return vocals, instrumental


def mix(
    ffmpeg: str,
    vocals: Path,
    instrumental: Path,
    dst: Path,
    *,
    vocal_gain: float = 1.0,
    music_gain: float = 0.85,
) -> Path:
    """Sum the converted voice over the original backing, then level it once."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    graph = (
        f"[0:a]volume={vocal_gain}[voice];"
        f"[1:a]volume={music_gain}[music];"
        "[voice][music]amix=inputs=2:duration=longest:normalize=0[mix];"
        "[mix]loudnorm=I=-16:TP=-1.5:LRA=11[out]"
    )
    _run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(vocals),
            "-i",
            str(instrumental),
            "-filter_complex",
            graph,
            "-map",
            "[out]",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "2",
            "-c:a",
            "pcm_s16le",
            str(dst),
        ]
    )
    _require(dst, "mix")
    return dst


def encode_mp3(ffmpeg: str, src: Path, dst: Path, *, bitrate: str = "192k") -> Path:
    dst.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(src),
            "-vn",
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            str(dst),
        ]
    )
    _require(dst, "mp3 encode")
    return dst


def _require(path: Path, what: str) -> None:
    if not path.exists() or path.stat().st_size == 0:
        raise AudioError(f"{what} produced no output at {path}")
