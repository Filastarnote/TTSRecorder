from __future__ import annotations

from pydantic import BaseModel, Field


class JobRequest(BaseModel):
    path: str = Field(description="Путь относительно DATA_DIR к WAV 16 kHz mono")
    model: str = "v3_e2e_rnnt"
    word_timestamps: bool = True


class JobCreated(BaseModel):
    job_id: str


class JobStatus(BaseModel):
    job_id: str
    status: str
    stage: str
    progress: int
    done_segments: int = 0
    total_segments: int = 0
    error: str | None = None


class WordOut(BaseModel):
    text: str
    start: float
    end: float


class SegmentOut(BaseModel):
    start: float
    end: float
    text: str
    words: list[WordOut] = []


class JobResult(BaseModel):
    job_id: str
    text: str
    segments: list[SegmentOut]
    device: str
    model: str
    audio_duration_sec: float
    processing_sec: float


class SegmentRequest(BaseModel):
    path: str = Field(description="Путь относительно DATA_DIR к WAV-окну (16 kHz mono)")
    word_timestamps: bool = True


class SegmentResult(BaseModel):
    text: str
    words: list[WordOut] = []
    duration_sec: float
    processing_sec: float
    device: str


class HealthOut(BaseModel):
    status: str
    model: str
    model_loaded: bool
    device: str
    torch: str
    load_time_s: float | None
    rss_mb: float
    selfcheck: str


class ModelInfo(BaseModel):
    name: str
    loaded: bool
    supports_streaming: bool
