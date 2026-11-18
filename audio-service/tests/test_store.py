from __future__ import annotations

from pathlib import Path

from audio_service.store import JobStore


def test_create_returns_queued_job(tmp_path: Path) -> None:
    store = JobStore(tmp_path / "jobs.db")
    job_id = store.create("cover", "/tmp/input.mp3")

    job = store.get(job_id)
    assert job is not None
    assert job.id == job_id
    assert job.kind == "cover"
    assert job.status == "queued"
    assert job.result_url is None
    assert store.input_path(job_id) == "/tmp/input.mp3"


def test_status_transitions_and_result_url(tmp_path: Path) -> None:
    store = JobStore(tmp_path / "jobs.db")
    job_id = store.create("cover", "/tmp/input.mp3", job_id="fixed123")

    assert job_id == "fixed123"
    store.set_status(job_id, "running", stage="separate")
    assert store.get(job_id).stage == "separate"

    store.set_status(job_id, "failed", error="boom")
    failed = store.get(job_id)
    assert failed.status == "failed" and failed.error == "boom"

    store.set_status(job_id, "succeeded", stage="done", result_path="/tmp/x.mp3")
    done = store.get(job_id)
    assert done.status == "succeeded"
    assert done.result_url == "/jobs/fixed123/result"
    assert store.result_path(job_id) == "/tmp/x.mp3"


def test_unknown_job_is_none(tmp_path: Path) -> None:
    store = JobStore(tmp_path / "jobs.db")
    assert store.get("nope") is None
    assert store.result_path("nope") is None
