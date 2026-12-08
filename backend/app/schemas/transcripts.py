from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class SpeakerOut(BaseModel):
    id: str
    label: str
    display_name: str | None = None
    color: str | None = None
    is_unknown: bool
    total_speech_sec: float
    segment_count: int


class SegmentOut(BaseModel):
    id: str
    idx: int
    start_sec: float
    end_sec: float
    text: str
    confidence: float | None = None
    is_edited: bool
    speaker: SpeakerOut | None = None
    words: list[dict] | None = None


class TranscriptOut(BaseModel):
    id: str
    job_id: str
    audio_file_id: str
    language: str
    model_name: str
    device: str | None = None
    full_text: str
    word_count: int
    char_count: int
    segment_count: int
    revision: int
    diarization_meta: dict | None = None
    created_at: datetime
    updated_at: datetime


class TranscriptPatch(BaseModel):
    language: str | None = None


class SegmentPatch(BaseModel):
    text: str | None = Field(default=None, max_length=20000)
    speaker_id: str | None = None


class SpeakerPatch(BaseModel):
    display_name: str | None = Field(default=None, max_length=255)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class SpeakerMerge(BaseModel):
    target_speaker_id: str
    source_speaker_ids: list[str] = Field(min_length=1)


class SearchMatch(BaseModel):
    segment_id: str
    idx: int
    start_sec: float
    end_sec: float
    text: str
    snippet: str
    speaker_label: str | None = None


class SearchOut(BaseModel):
    query: str
    matches: list[SearchMatch]
    total: int
