from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class FileOut(BaseModel):
    id: str
    original_name: str
    mime_type: str
    extension: str
    codec: str | None = None
    size_bytes: int
    sha256: str
    duration_sec: float | None = None
    sample_rate: int | None = None
    channels: int | None = None
    status: str
    created_at: datetime


class DuplicateRef(BaseModel):
    original_name: str
    existing_id: str


class FileListOut(BaseModel):
    items: list[FileOut]
    duplicates: list[DuplicateRef] = []
