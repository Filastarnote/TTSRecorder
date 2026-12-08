from __future__ import annotations

import json
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Segment, Transcript


def recompute_transcript(session: Session, transcript: Transcript) -> None:
    segments = list(
        session.scalars(
            select(Segment).where(Segment.transcript_id == transcript.id).order_by(Segment.idx)
        )
    )
    transcript.full_text = " ".join(s.text.strip() for s in segments if s.text.strip())
    transcript.word_count = len(transcript.full_text.split())
    transcript.char_count = len(transcript.full_text)
    transcript.segment_count = len(segments)
    transcript.revision += 1
    transcript.updated_at = datetime.now(timezone.utc)
    session.add(transcript)


def diarization_meta(transcript: Transcript) -> dict | None:
    if not transcript.diarization_meta_json:
        return None
    try:
        return json.loads(transcript.diarization_meta_json)
    except ValueError:
        return None
