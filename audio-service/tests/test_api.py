from __future__ import annotations

import threading
import time
from pathlib import Path

from fastapi.testclient import TestClient

from audio_service.config import Settings
from audio_service.main import create_app


class FakePipeline:
    """Stands in for Demucs + RVC so the API can be tested without them."""

    def __init__(self, data_dir: Path, *, fail: bool = False, gate=None) -> None:
        self.data_dir = data_dir
        self.fail = fail
        self.gate = gate

    def run(self, job_id: str) -> Path:
        if self.gate is not None:
            self.gate.wait(timeout=5)
        if self.fail:
            raise RuntimeError("separation exploded")
        out = self.data_dir / job_id / "cover.mp3"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(b"ID3fake")
        return out


def _wait_for(client: TestClient, job_id: str, statuses: set[str], timeout: float = 5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        body = client.get(f"/jobs/{job_id}").json()
        if body["status"] in statuses:
            return body
        time.sleep(0.02)
    raise AssertionError(f"job stuck: {body}")


def _settings(make_settings, **overrides) -> Settings:
    return make_settings(**overrides)


def test_healthz(make_settings) -> None:
    settings = _settings(make_settings)
    with TestClient(create_app(settings, FakePipeline(settings.data_dir))) as client:
        body = client.get("/healthz").json()
    assert body["status"] == "ok"
    assert body["queue_depth"] >= 0
    assert body["voice_ready"] is False


def test_cover_job_runs_and_serves_mp3(make_settings) -> None:
    settings = _settings(make_settings)
    with TestClient(create_app(settings, FakePipeline(settings.data_dir))) as client:
        response = client.post(
            "/jobs", files={"file": ("song.mp3", b"ID3song", "audio/mpeg")}
        )
        assert response.status_code == 202
        job_id = response.json()["id"]

        done = _wait_for(client, job_id, {"succeeded", "failed"})
        assert done["status"] == "succeeded"
        assert done["result_url"] == f"/jobs/{job_id}/result"

        result = client.get(done["result_url"])
        assert result.status_code == 200
        assert result.headers["content-type"] == "audio/mpeg"
        assert result.content == b"ID3fake"


def test_uploaded_file_lands_in_job_folder(make_settings) -> None:
    settings = _settings(make_settings)
    with TestClient(create_app(settings, FakePipeline(settings.data_dir))) as client:
        job_id = client.post(
            "/jobs", files={"file": ("track.ogg", b"OggSdata", "audio/ogg")}
        ).json()["id"]
        _wait_for(client, job_id, {"succeeded", "failed"})

    assert (settings.data_dir / job_id / "input.ogg").read_bytes() == b"OggSdata"


def test_failed_job_records_the_error(make_settings) -> None:
    settings = _settings(make_settings)
    with TestClient(
        create_app(settings, FakePipeline(settings.data_dir, fail=True))
    ) as client:
        job_id = client.post(
            "/jobs", files={"file": ("song.mp3", b"x", "audio/mpeg")}
        ).json()["id"]
        failed = _wait_for(client, job_id, {"failed"})

    assert failed["status"] == "failed"
    assert "separation exploded" in failed["error"]
    assert failed["result_url"] is None


def test_refuses_jobs_without_a_voice_model(make_settings) -> None:
    settings = _settings(make_settings)
    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/jobs", files={"file": ("song.mp3", b"x", "audio/mpeg")}
        )
    assert response.status_code == 503
    assert "voice model not configured" in response.json()["detail"]


def test_rejects_oversized_upload(make_settings) -> None:
    settings = _settings(make_settings, max_upload_mb=1)
    with TestClient(create_app(settings, FakePipeline(settings.data_dir))) as client:
        response = client.post(
            "/jobs", files={"file": ("song.mp3", b"x" * (1024 * 1024 + 10), "audio/mpeg")}
        )
    assert response.status_code == 413


def test_result_is_409_before_the_job_finishes(make_settings) -> None:
    settings = _settings(make_settings)
    gate = threading.Event()
    pipeline = FakePipeline(settings.data_dir, gate=gate)
    with TestClient(create_app(settings, pipeline)) as client:
        job = client.post(
            "/jobs", files={"file": ("song.mp3", b"x", "audio/mpeg")}
        ).json()
        assert job["status"] == "queued"

        response = client.get(f"/jobs/{job['id']}/result")
        assert response.status_code == 409
        assert "queued" in response.json()["detail"]
        gate.set()


def test_unknown_job_is_404(make_settings) -> None:
    settings = _settings(make_settings)
    with TestClient(create_app(settings, FakePipeline(settings.data_dir))) as client:
        assert client.get("/jobs/nope").status_code == 404
        assert client.get("/jobs/nope/result").status_code == 404
