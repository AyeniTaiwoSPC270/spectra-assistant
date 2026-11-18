from __future__ import annotations

from pathlib import Path

import pytest

from audio_service import audio


def _fake_run(monkeypatch, creates):
    calls = []

    def fake(cmd, **kwargs):
        calls.append((list(cmd), kwargs))
        for item in creates(cmd):
            path = Path(item)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"RIFF")

    monkeypatch.setattr(audio, "_run", fake)
    return calls


def test_normalise_pins_pcm_stereo(monkeypatch, tmp_path: Path) -> None:
    dst = tmp_path / "source.wav"
    calls = _fake_run(monkeypatch, lambda cmd: [dst])

    audio.normalise("ffmpeg", tmp_path / "in.ogg", dst)

    cmd, _ = calls[0]
    assert cmd[0] == "ffmpeg" and "-vn" in cmd
    assert cmd[cmd.index("-ac") + 1] == "2"
    assert cmd[cmd.index("-ar") + 1] == str(audio.SAMPLE_RATE)
    assert cmd[cmd.index("-c:a") + 1] == "pcm_s16le"


def test_separate_stems_uses_two_stem_mode(monkeypatch, tmp_path: Path) -> None:
    source = tmp_path / "source.wav"
    out_dir = tmp_path / "stems"
    stem_dir = out_dir / "htdemucs" / "source"
    calls = _fake_run(
        monkeypatch,
        lambda cmd: [stem_dir / "vocals.wav", stem_dir / "no_vocals.wav"],
    )

    vocals, instrumental = audio.separate_stems(source, out_dir, python="py")

    assert vocals.name == "vocals.wav"
    assert instrumental.name == "no_vocals.wav"
    cmd, kwargs = calls[0]
    assert cmd[:3] == ["py", "-m", "demucs.separate"]
    assert "--two-stems=vocals" in cmd
    assert cmd[cmd.index("-n") + 1] == "htdemucs"
    assert cmd[cmd.index("-j") + 1] == "1"
    assert kwargs.get("nice") is True


def test_mix_sums_voice_and_backing_without_normalising(monkeypatch, tmp_path: Path) -> None:
    dst = tmp_path / "master.wav"
    calls = _fake_run(monkeypatch, lambda cmd: [dst])

    audio.mix("ffmpeg", tmp_path / "v.wav", tmp_path / "i.wav", dst, music_gain=0.5)

    cmd, _ = calls[0]
    graph = cmd[cmd.index("-filter_complex") + 1]
    assert "amix=inputs=2" in graph
    assert "normalize=0" in graph
    assert "volume=0.5" in graph
    assert "loudnorm" in graph
    assert cmd[cmd.index("-map") + 1] == "[out]"


def test_encode_mp3_reports_bitrate(monkeypatch, tmp_path: Path) -> None:
    dst = tmp_path / "cover.mp3"
    calls = _fake_run(monkeypatch, lambda cmd: [dst])

    audio.encode_mp3("ffmpeg", tmp_path / "master.wav", dst, bitrate="320k")

    cmd, _ = calls[0]
    assert cmd[cmd.index("-c:a") + 1] == "libmp3lame"
    assert cmd[cmd.index("-b:a") + 1] == "320k"


def test_missing_output_is_an_error(monkeypatch, tmp_path: Path) -> None:
    _fake_run(monkeypatch, lambda cmd: [])
    with pytest.raises(audio.AudioError, match="produced no output"):
        audio.normalise("ffmpeg", tmp_path / "in.ogg", tmp_path / "out.wav")
