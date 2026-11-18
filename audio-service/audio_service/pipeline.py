"""The cover pipeline.

A sung cover is a fork, not a chain:

    song ─▶ Demucs ─┬─▶ vocals ─▶ RVC (trained voice) ─┐
                    └─▶ instrumental ──────────────────┴─▶ mix ─▶ mp3

The voice is converted once, and the converted voice is what goes back over the
backing track. Nothing is counted twice.
"""

from __future__ import annotations

from pathlib import Path
from typing import Callable

from . import audio
from .config import Settings
from .spaces import RvcConverter
from .store import JobStore


class PipelineError(RuntimeError):
    """A job could not be completed."""


class CoverPipeline:
    def __init__(
        self,
        settings: Settings,
        store: JobStore,
        converter: RvcConverter | None = None,
    ) -> None:
        self.settings = settings
        self.store = store
        self._converter = converter

    def converter(self) -> RvcConverter:
        if self._converter is None:
            if not self.settings.voice_ready:
                raise PipelineError(
                    "voice model not configured: set AUDIO_VOICE_MODEL and AUDIO_VOICE_INDEX"
                )
            assert self.settings.voice_model and self.settings.voice_index
            self._converter = RvcConverter(
                self.settings.rvc_space,
                self.settings.voice_model,
                self.settings.voice_index,
                pitch_shift=self.settings.pitch_shift,
                index_rate=self.settings.index_rate,
                token=self.settings.hf_token,
            )
        return self._converter

    def run(self, job_id: str) -> Path:
        """Run one cover job, recording each stage, and return the mp3."""
        settings = self.settings
        raw = self.store.input_path(job_id)
        if not raw:
            raise PipelineError(f"job {job_id} has no input file")
        workdir = settings.data_dir / job_id
        workdir.mkdir(parents=True, exist_ok=True)

        def stage(name: str) -> None:
            self.store.set_status(job_id, "running", stage=name)

        stage("normalise")
        source = audio.normalise(settings.ffmpeg, Path(raw), workdir / "source.wav")

        stage("separate")
        vocals, instrumental = audio.separate_stems(
            source,
            workdir / "stems",
            model=settings.demucs_model,
            device=settings.demucs_device,
            python=settings.demucs_python,
        )

        stage("convert")
        converted = self.converter().convert(vocals, workdir)

        stage("mix")
        master = audio.mix(
            settings.ffmpeg,
            converted,
            instrumental,
            workdir / "master.wav",
            vocal_gain=settings.vocal_gain,
            music_gain=settings.music_gain,
        )

        stage("encode")
        mp3 = audio.encode_mp3(
            settings.ffmpeg, master, workdir / "cover.mp3", bitrate=settings.mp3_bitrate
        )
        return mp3


def run_job(
    pipeline: CoverPipeline,
    store: JobStore,
    job_id: str,
    on_done: Callable[[str, Path], None] | None = None,
) -> None:
    """Execute a job, turning any failure into a recorded, readable status."""
    try:
        result = pipeline.run(job_id)
        store.set_status(
            job_id, "succeeded", stage="done", result_path=str(result)
        )
        if on_done:
            on_done(job_id, result)
    except Exception as exc:  # noqa: BLE001 - surfaced through the job record
        store.set_status(job_id, "failed", stage=None, error=str(exc)[:500])
