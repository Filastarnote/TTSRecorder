from __future__ import annotations

from typing import Literal

from datetime import datetime

from pydantic import BaseModel, Field


class JobOptions(BaseModel):
    diarization: bool = True
    language: str = "ru"
    num_speakers: int | None = Field(default=None, ge=1, le=20)


class JobCreate(BaseModel):
    audio_file_ids: list[str] = Field(min_length=1, max_length=20)
    options: JobOptions = JobOptions()
    model: Literal["v3_e2e_rnnt"] = "v3_e2e_rnnt"


class JobError(BaseModel):
    code: str
    message: str
    details: dict = {}


class JobTimings(BaseModel):
    queued_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    audio_duration_sec: float | None = None
    processing_sec: float | None = None
    rtf: float | None = None


class JobOut(BaseModel):
    id: str
    audio_file_id: str
    status: str
    stage: str
    progress: int
    cancel_requested: bool
    attempt: int
    options: dict
    asr_model: str
    asr_device: str | None = None
    diarization_enabled: bool
    transcript_id: str | None = None
    error: JobError | None = None
    timings: JobTimings


class JobEventOut(BaseModel):
    id: int
    type: str
    status_from: str | None = None
    status_to: str | None = None
    progress: int | None = None
    message: str | None = None
    payload: dict | None = None
    created_at: datetime
