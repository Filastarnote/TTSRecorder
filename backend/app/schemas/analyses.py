from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

AnalysisKind = Literal[
    "short_summary",
    "detailed_summary",
    "topics",
    "key_points",
    "decisions",
    "action_items",
    "questions",
    "meeting_review",
    "structure",
]


class AnalysisRequest(BaseModel):
    kinds: list[AnalysisKind] = Field(min_length=1, max_length=9)
    provider: str | None = None
    model: str | None = None
    force: bool = False


class AnalysisError(BaseModel):
    code: str
    message: str


class AnalysisOut(BaseModel):
    id: str
    transcript_id: str
    kind: str
    status: str
    provider: str | None = None
    model: str | None = None
    prompt_version: str
    attempts: int
    input_tokens: int | None = None
    output_tokens: int | None = None
    result: dict | None = None
    error: AnalysisError | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
