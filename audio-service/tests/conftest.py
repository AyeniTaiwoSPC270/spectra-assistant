from __future__ import annotations

from pathlib import Path

import pytest

from audio_service.config import Settings


@pytest.fixture
def make_settings(tmp_path: Path):
    def _make(**overrides) -> Settings:
        defaults = {"data_dir": tmp_path / "audio", "ffmpeg": "ffmpeg"}
        defaults.update(overrides)
        return Settings(**defaults)

    return _make
