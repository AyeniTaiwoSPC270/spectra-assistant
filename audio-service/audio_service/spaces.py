"""Hugging Face Space adapter for voice conversion (RVC).

Only one job is asked of a Space: turn a vocals stem into the trained voice.
`r3gm/rvc_zero` is the live, free, anonymous ZeroGPU Space that does it:

    /run(audio_files: list, file_m: filepath, file_index: filepath, ...) -> list

Space calls are the flakiest part of the chain, so each job gets a small
number of retries with backoff before the whole job is failed.
"""

from __future__ import annotations

import os
import shutil
import time
from pathlib import Path
from typing import Any, Callable

DEFAULT_PITCH_ALGORITHM = "rmvpe+"


class ConversionError(RuntimeError):
    """Voice conversion failed after every attempt."""


def _default_client(space: str, token: str | None = None) -> Any:
    """gradio_client calls this `token`; it is what lifts the ZeroGPU quota."""
    from gradio_client import Client

    return Client(space, token=token, verbose=False)


def _default_sleep(seconds: float) -> None:  # pragma: no cover - trivial
    time.sleep(seconds)


def _first_path(result: Any) -> str:
    """Pull a local file path out of whatever shape the Space returns."""
    items = result if isinstance(result, (list, tuple)) else [result]
    for item in items:
        if isinstance(item, dict):
            candidate = item.get("path") or item.get("url")
        elif isinstance(item, (str, os.PathLike)):
            candidate = os.fspath(item)
        else:
            candidate = None
        if candidate:
            return str(candidate)
    raise ConversionError(f"Space returned no usable file: {result!r}")


FATAL_MARKERS = (
    "exceeded your zerogpu runs limit",
    "authenticate with a hugging face token",
    "quota",
    "unauthorized",
    "invalid token",
)


def _is_fatal(exc: Exception) -> bool:
    """Errors that retrying cannot fix: no quota, or no valid credentials."""
    message = str(exc).lower()
    return any(marker in message for marker in FATAL_MARKERS)


class RvcConverter:
    def __init__(
        self,
        space: str,
        model_path: Path,
        index_path: Path,
        *,
        pitch_shift: float = 0.0,
        index_rate: float = 0.75,
        token: str | None = None,
        attempts: int = 3,
        backoff: float = 2.0,
        pitch_algorithm: str = DEFAULT_PITCH_ALGORITHM,
        client_factory: Callable[[str], Any] | None = None,
        sleep: Callable[[float], None] = _default_sleep,
    ) -> None:
        self.space = space
        self.token = token
        self.model_path = Path(model_path)
        self.index_path = Path(index_path)
        self.pitch_shift = pitch_shift
        self.index_rate = index_rate
        self.attempts = max(1, attempts)
        self.backoff = backoff
        self.pitch_algorithm = pitch_algorithm
        self._client_factory = client_factory or (
            lambda space: _default_client(space, token)
        )
        self._sleep = sleep
        self._client: Any = None

    def convert(self, vocals: Path, out_dir: Path) -> Path:
        last_error: Exception | None = None
        for attempt in range(1, self.attempts + 1):
            try:
                return self._attempt(vocals, out_dir)
            except Exception as exc:  # noqa: BLE001 - retried, then reported
                if _is_fatal(exc):
                    # A spent GPU quota or a rejected token cannot fix itself
                    # between attempts; fail at once and say what to do.
                    raise ConversionError(str(exc)) from exc
                last_error = exc
                if attempt < self.attempts:
                    self._sleep(self.backoff * attempt)
        raise ConversionError(
            f"voice conversion failed after {self.attempts} attempts: {last_error}"
        )

    def _attempt(self, vocals: Path, out_dir: Path) -> Path:
        from gradio_client import handle_file

        client = self._client or self._client_factory(self.space)
        self._client = client
        result = client.predict(
            audio_files=[handle_file(str(vocals))],
            file_m=handle_file(str(self.model_path)),
            file_index=handle_file(str(self.index_path)),
            pitch_alg=self.pitch_algorithm,
            pitch_lvl=self.pitch_shift,
            index_inf=self.index_rate,
            api_name="/run",
        )
        source = Path(_first_path(result))
        if not source.exists():
            # A retry with a fresh client is the only sane response here.
            self._client = None
            raise ConversionError(f"Space result missing on disk: {source}")
        out_dir.mkdir(parents=True, exist_ok=True)
        target = out_dir / "converted.wav"
        shutil.copyfile(source, target)
        return target
