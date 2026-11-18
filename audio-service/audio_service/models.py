"""Wire models for the HTTP API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

Status = Literal["queued", "running", "succeeded", "failed"]


class Job(BaseModel):
    id: str
    kind: str
    status: Status
    stage: str | None = None
    error: str | None = None
    result_url: str | None = None
    created_at: str
    updated_at: str


class Health(BaseModel):
    status: Literal["ok"] = "ok"
    queue_depth: int
    voice_ready: bool
