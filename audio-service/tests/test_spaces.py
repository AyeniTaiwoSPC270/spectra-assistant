from __future__ import annotations

from pathlib import Path

import pytest

from audio_service import spaces
from audio_service.spaces import ConversionError, RvcConverter


class FakeClient:
    def __init__(self, result=None, error: Exception | None = None) -> None:
        self.result = result
        self.error = error
        self.calls: list[dict] = []
        self.remaining_errors = 0

    def predict(self, **kwargs):
        self.calls.append(kwargs)
        if self.remaining_errors > 0:
            self.remaining_errors -= 1
            raise RuntimeError("space blew up")
        if self.error:
            raise self.error
        return self.result


def _converter(client, tmp_path: Path, **overrides):
    # handle_file() checks the path exists, so the fixtures must be real files.
    model = tmp_path / "voice.pth"
    index = tmp_path / "voice.index"
    model.write_bytes(b"pth")
    index.write_bytes(b"index")
    vocals = tmp_path / "vocals.wav"
    vocals.write_bytes(b"RIFFvocals")

    sleeps: list[float] = []
    converter = RvcConverter(
        "r3gm/rvc_zero",
        model,
        index,
        pitch_shift=12,
        client_factory=lambda space: client,
        sleep=sleeps.append,
        **overrides,
    )
    return converter, sleeps


def test_convert_calls_run_endpoint_and_copies_result(tmp_path: Path) -> None:
    remote = tmp_path / "remote_out.wav"
    remote.write_bytes(b"RIFFconverted")
    client = FakeClient(result=[{"path": str(remote)}])
    converter, _ = _converter(client, tmp_path)

    out = converter.convert(tmp_path / "vocals.wav", tmp_path / "work")

    assert out == tmp_path / "work" / "converted.wav"
    assert out.read_bytes() == b"RIFFconverted"

    call = client.calls[0]
    assert call["api_name"] == "/run"
    assert isinstance(call["audio_files"], list) and len(call["audio_files"]) == 1
    assert call["pitch_lvl"] == 12
    assert call["pitch_alg"] == spaces.DEFAULT_PITCH_ALGORITHM
    assert call["file_m"]["path"].endswith("voice.pth")
    assert call["file_index"]["path"].endswith("voice.index")


def test_convert_retries_then_succeeds(tmp_path: Path) -> None:
    remote = tmp_path / "out.wav"
    remote.write_bytes(b"RIFF")
    client = FakeClient(result=[remote])
    client.remaining_errors = 2
    converter, sleeps = _converter(client, tmp_path)

    out = converter.convert(tmp_path / "vocals.wav", tmp_path / "work")

    assert out.exists()
    assert len(client.calls) == 3
    assert sleeps == [2.0, 4.0]


def test_convert_gives_up_after_attempts(tmp_path: Path) -> None:
    client = FakeClient(error=RuntimeError("gpu unavailable"))
    converter, _ = _converter(client, tmp_path, attempts=2)

    with pytest.raises(ConversionError, match="after 2 attempts"):
        converter.convert(tmp_path / "vocals.wav", tmp_path / "work")
    assert len(client.calls) == 2


def test_token_reaches_the_client(monkeypatch, tmp_path: Path) -> None:
    seen = []
    monkeypatch.setattr(
        spaces,
        "_default_client",
        lambda space, token=None: seen.append((space, token)) or object(),
    )

    converter = RvcConverter(
        "r3gm/rvc_zero",
        tmp_path / "voice.pth",
        tmp_path / "voice.index",
        token="hf_example",
    )
    converter._client_factory("r3gm/rvc_zero")

    assert seen == [("r3gm/rvc_zero", "hf_example")]


def test_quota_error_is_not_retried(tmp_path: Path) -> None:
    client = FakeClient(
        error=RuntimeError(
            "You have exceeded your ZeroGPU runs limit. Authenticate with a "
            "Hugging Face token for more quota"
        )
    )
    converter, sleeps = _converter(client, tmp_path)

    with pytest.raises(ConversionError, match="exceeded your ZeroGPU runs limit"):
        converter.convert(tmp_path / "vocals.wav", tmp_path / "work")

    assert len(client.calls) == 1
    assert sleeps == []


def test_missing_result_file_forces_retry(tmp_path: Path) -> None:
    client = FakeClient(result=[{"path": str(tmp_path / "gone.wav")}])
    converter, _ = _converter(client, tmp_path, attempts=1)

    with pytest.raises(ConversionError, match="missing on disk"):
        converter.convert(tmp_path / "vocals.wav", tmp_path / "work")


def test_first_path_accepts_plain_strings_and_dicts() -> None:
    assert spaces._first_path("a.wav") == "a.wav"
    assert spaces._first_path([{"url": "b.wav"}]) == "b.wav"
    with pytest.raises(ConversionError):
        spaces._first_path([])
