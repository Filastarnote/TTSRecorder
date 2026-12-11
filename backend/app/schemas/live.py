from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class LiveSessionCreate(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    num_speakers: int | None = Field(default=None, ge=1, le=20)
    diarization: bool = True


class LiveSegmentOut(BaseModel):
    idx: int
    start_sec: float
    end_sec: float
    text: str
    is_draft: bool


class LiveSessionOut(BaseModel):
    id: str
    title: str
    status: str
    duration_sec: float
    num_speakers: int | None = None
    diarization_enabled: bool
    job_id: str | None = None
    error_message: str | None = None
    created_at: datetime
    updated_at: datetime


class LiveSessionDetail(BaseModel):
    session: LiveSessionOut
    segments: list[LiveSegmentOut] = []


class FinalizeResult(BaseModel):
    session_id: str
    status: str
    job_id: str | None = None
    duration_sec: float