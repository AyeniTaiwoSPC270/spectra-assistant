"""FastAPI app for the local audio service."""

from __future__ import annotations

import queue
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse

from .audio import safe_suffix
from .config import Settings, load_settings
from .models import Health, Job
from .pipeline import CoverPipeline, run_job
from .store import JobStore


class Worker:
    """One thread, one job at a time: the box has a single core."""

    def __init__(self, pipeline: Any, store: JobStore) -> None:
        self.pipeline = pipeline
        self.store = store
        self.queue: queue.Queue[str] = queue.Queue()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="audio-worker", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self.queue.put("")  # unblock the get()
        self._thread.join(timeout=5)

    def submit(self, job_id: str) -> None:
        self.queue.put(job_id)

    def _loop(self) -> None:
        while not self._stop.is_set():
            job_id = self.queue.get()
            if not job_id or self._stop.is_set():
                break
            run_job(self.pipeline, self.store, job_id)


def create_app(
    settings: Settings | None = None, pipeline: Any | None = None
) -> FastAPI:
    settings = settings or load_settings()
    injected_pipeline = pipeline is not None

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = settings
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        store = JobStore(settings.data_dir / "jobs.db")
        app.state.store = store
        app.state.pipeline = pipeline or CoverPipeline(settings, store)
        worker = Worker(app.state.pipeline, store)
        app.state.worker = worker
        worker.start()
        try:
            yield
        finally:
            worker.stop()

    app = FastAPI(title="spectra-audio-service", version="1.0.0", lifespan=lifespan)

    def store_of(request: Request) -> JobStore:
        return request.app.state.store

    @app.get("/healthz", response_model=Health)
    def healthz(request: Request) -> Health:
        return Health(
            queue_depth=request.app.state.worker.queue.qsize(),
            voice_ready=settings.voice_ready,
        )

    @app.post("/jobs", response_model=Job, status_code=status.HTTP_202_ACCEPTED)
    def create_job(request: Request, file: UploadFile) -> Job:
        if not settings.voice_ready and not injected_pipeline:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "voice model not configured: set AUDIO_VOICE_MODEL and "
                    "AUDIO_VOICE_INDEX to the trained .pth and .index files"
                ),
            )

        store = store_of(request)
        job_id = uuid.uuid4().hex[:16]
        workdir = settings.data_dir / job_id
        workdir.mkdir(parents=True, exist_ok=True)
        suffix = safe_suffix(file.filename)
        target = workdir / f"input{suffix}"

        limit = settings.max_upload_mb * 1024 * 1024
        written = 0
        with target.open("wb") as out:
            while chunk := file.file.read(1024 * 1024):
                written += len(chunk)
                if written > limit:
                    target.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"file larger than {settings.max_upload_mb} MB",
                    )
                out.write(chunk)

        store.create("cover", str(target), job_id=job_id)
        request.app.state.worker.submit(job_id)
        job = store.get(job_id)
        assert job is not None
        return job

    @app.get("/jobs/{job_id}", response_model=Job)
    def get_job(request: Request, job_id: str) -> Job:
        job = store_of(request).get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="unknown job")
        return job

    @app.get("/jobs/{job_id}/result")
    def get_result(request: Request, job_id: str) -> FileResponse:
        store = store_of(request)
        job = store.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="unknown job")
        if job.status != "succeeded":
            raise HTTPException(
                status_code=409, detail=f"job is {job.status}, not ready"
            )
        path = store.result_path(job_id)
        if not path or not Path(path).exists():
            raise HTTPException(status_code=410, detail="result file is gone")
        return FileResponse(path, media_type="audio/mpeg", filename=f"{job_id}.mp3")

    return app

