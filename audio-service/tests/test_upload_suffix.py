from audio_service.audio import safe_suffix


def test_only_audio_extensions_are_kept() -> None:
    assert safe_suffix("song.MP3") == ".mp3"
    assert safe_suffix("voice.opus") == ".opus"
    # A playlist or list file could make ffmpeg read other local files.
    for name in ["x.m3u8", "list.txt", "a.ffconcat", "evil", None, "", "a.mp3.sh"]:
        assert safe_suffix(name) == ".mp3"
