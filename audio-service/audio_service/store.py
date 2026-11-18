"""SQLite job store.

One small table next to the audio files. No Redis, no Celery: a single worker
thread drains an in-process queue, and this table is what survives a restart.
"""

from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .models import Job

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    status      TEXT NOT NULL,
    stage       TEXT,
    error       TEXT,
    input_path  TEXT,
    result_path TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class JobStore:
    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.executescript(SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        return conn

    def create(self, kind: str, input_path: str, job_id: str | None = None) -> str:
        job_id = job_id or uuid.uuid4().hex[:16]
        stamp = _now()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO jobs (id, kind, status, stage, input_path, created_at, updated_at)"
                " VALUES (?, ?, 'queued', NULL, ?, ?, ?)",
                (job_id, kind, input_path, stamp, stamp),
            )
        return job_id

    def get(self, job_id: str) -> Job | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return self._to_job(row) if row else None

    def set_status(
        self,
        job_id: str,
        status: str,
        *,
        stage: str | None = None,
        error: str | None = None,
        result_path: str | None = None,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                "UPDATE jobs SET status = ?, stage = ?, error = ?,"
                " result_path = COALESCE(?, result_path), updated_at = ? WHERE id = ?",
                (status, stage, error, result_path, _now(), job_id),
            )

    def result_path(self, job_id: str) -> str | None:
        return self._field(job_id, "result_path")

    def input_path(self, job_id: str) -> str | None:
        return self._field(job_id, "input_path")

    def _field(self, job_id: str, column: str) -> str | None:
        with self._connect() as conn:
            row = conn.execute(
                f"SELECT {column} FROM jobs WHERE id = ?", (job_id,)
            ).fetchone()
        return row[column] if row else None

    def _to_job(self, row: sqlite3.Row) -> Job:
        job_id = row["id"]
        return Job(
            id=job_id,
            kind=row["kind"],
            status=row["status"],
            stage=row["stage"],
            error=row["error"],
            result_url=(
                f"/jobs/{job_id}/result" if row["status"] == "succeeded" else None
            ),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
