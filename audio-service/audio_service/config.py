"""Settings for the local audio service, loaded from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _env_path(name: str, default: Path | None) -> Path | None:
    raw = os.environ.get(name, "").strip()
    return Path(raw).expanduser() if raw else default


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    return float(raw) if raw else default


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    return int(raw) if raw else default


@dataclass(frozen=True)
class Settings:
    """Runtime configuration. Everything has a free-tier default."""

    data_dir: Path
    voice_model: Path | None = None
    voice_index: Path | None = None
    rvc_space: str = "r3gm/rvc_zero"
    hf_token: str | None = None
    pitch_shift: float = 0.0
    index_rate: float = 0.75
    demucs_model: str = "htdemucs"
    demucs_device: str = "cpu"
    demucs_python: str = ""
    ffmpeg: str = "ffmpeg"
    max_upload_mb: int = 40
    vocal_gain: float = 1.0
    music_gain: float = 0.85
    mp3_bitrate: str = "192k"

    @property
    def voice_ready(self) -> bool:
        """A cover needs both the trained voice and its index file."""
        return bool(
            self.voice_model
            and self.voice_index
            and self.voice_model.exists()
            and self.voice_index.exists()
        )


def load_settings() -> Settings:
    here = Path(__file__).resolve().parent.parent
    default_data = Path(os.environ.get("AUDIO_DATA_DIR") or (here.parent / "data" / "audio"))
    return Settings(
        data_dir=default_data,
        voice_model=_env_path("AUDIO_VOICE_MODEL", None),
        voice_index=_env_path("AUDIO_VOICE_INDEX", None),
        rvc_space=os.environ.get("AUDIO_RVC_SPACE", "r3gm/rvc_zero"),
        hf_token=(
            os.environ.get("AUDIO_HF_TOKEN", "").strip()
            or os.environ.get("HF_TOKEN", "").strip()
            or None
        ),
        pitch_shift=_env_float("AUDIO_PITCH_SHIFT", 0.0),
        index_rate=_env_float("AUDIO_INDEX_RATE", 0.75),
        demucs_model=os.environ.get("AUDIO_DEMUCS_MODEL", "htdemucs"),
        demucs_device=os.environ.get("AUDIO_DEMUCS_DEVICE", "cpu"),
        demucs_python=os.environ.get("AUDIO_DEMUCS_PYTHON", ""),
        ffmpeg=os.environ.get("AUDIO_FFMPEG", "ffmpeg"),
        max_upload_mb=_env_int("AUDIO_MAX_UPLOAD_MB", 40),
        vocal_gain=_env_float("AUDIO_VOCAL_GAIN", 1.0),
        music_gain=_env_float("AUDIO_MUSIC_GAIN", 0.85),
        mp3_bitrate=os.environ.get("AUDIO_MP3_BITRATE", "192k"),
    )
