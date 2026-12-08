from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import SessionDep
from app.api.serializers import segment_out, speaker_out, transcript_out
from app.core.errors import AppError
from app.core.security import verify_token
from app.db.models import AudioFile, Segment, Speaker, Transcript
from app.schemas.common import Page
from app.schemas.transcripts import (
    SearchMatch,
    SearchOut,
    SegmentOut,
    SegmentPatch,
    SpeakerMerge,
    SpeakerOut,
    SpeakerPatch,
    TranscriptOut,
    TranscriptPatch,
)
from app.services.exports import render
from app.services.transcripts import recompute_transcript

router = APIRouter(tags=["transcripts"], dependencies=[Depends(verify_token)])


def _get_transcript(session: Session, transcript_id: str) -> Transcript:
    transcript = session.get(Transcript, transcript_id)
    if transcript is None:
        raise AppError("NOT_FOUND", "Транскрипт не найден", 404)
    return transcript


def _speaker_map(session: Session, transcript_id: str) -> dict[str, Speaker]:
    return {
        speaker.id: speaker
        for speaker in session.scalars(
            select(Speaker).where(Speaker.transcript_id == transcript_id)
        )
    }


@router.get("/transcripts", response_model=Page[TranscriptOut])
def list_transcripts(
    session: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> Page[TranscriptOut]:
    stmt = select(Transcript).order_by(Transcript.created_at.desc()).limit(limit).offset(offset)
    items = [transcript_out(t) for t in session.scalars(stmt)]
    total = int(session.scalar(select(func.count()).select_from(Transcript)) or 0)
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.get("/transcripts/{transcript_id}", response_model=TranscriptOut)
def get_transcript(transcript_id: str, session: SessionDep) -> TranscriptOut:
    return transcript_out(_get_transcript(session, transcript_id))


@router.patch("/transcripts/{transcript_id}", response_model=TranscriptOut)
def patch_transcript(
    transcript_id: str, payload: TranscriptPatch, session: SessionDep
) -> TranscriptOut:
    transcript = _get_transcript(session, transcript_id)
    if payload.language is not None:
        transcript.language = payload.language
        transcript.revision += 1
    session.commit()
    return transcript_out(transcript)


@router.get("/transcripts/{transcript_id}/segments", response_model=Page[SegmentOut])
def list_segments(
    transcript_id: str,
    session: SessionDep,
    speaker_id: str | None = None,
    from_sec: float | None = None,
    to_sec: float | None = None,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
) -> Page[SegmentOut]:
    _get_transcript(session, transcript_id)
    stmt = select(Segment).where(Segment.transcript_id == transcript_id)
    count_stmt = (
        select(func.count()).select_from(Segment).where(Segment.transcript_id == transcript_id)
    )
    if speaker_id:
        stmt = stmt.where(Segment.speaker_id == speaker_id)
        count_stmt = count_stmt.where(Segment.speaker_id == speaker_id)
    if from_sec is not None:
        stmt = stmt.where(Segment.end_sec > from_sec)
        count_stmt = count_stmt.where(Segment.end_sec > from_sec)
    if to_sec is not None:
        stmt = stmt.where(Segment.start_sec < to_sec)
        count_stmt = count_stmt.where(Segment.start_sec < to_sec)
    stmt = stmt.order_by(Segment.idx).limit(limit).offset(offset)
    speakers = _speaker_map(session, transcript_id)
    items = [
        segment_out(segment, speakers.get(segment.speaker_id))
        for segment in session.scalars(stmt)
    ]
    total = int(session.scalar(count_stmt) or 0)
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.patch("/segments/{segment_id}", response_model=SegmentOut)
def patch_segment(segment_id: str, payload: SegmentPatch, session: SessionDep) -> SegmentOut:
    segment = session.get(Segment, segment_id)
    if segment is None:
        raise AppError("NOT_FOUND", "Сегмент не найден", 404)
    transcript = _get_transcript(session, segment.transcript_id)
    if payload.speaker_id is not None:
        speaker = session.get(Speaker, payload.speaker_id)
        if speaker is None or speaker.transcript_id != transcript.id:
            raise AppError("VALIDATION_ERROR", "Спикер не принадлежит этому транскрипту")
        segment.speaker_id = speaker.id
    if payload.text is not None:
        segment.text = payload.text.strip()
        segment.is_edited = True
        segment.edited_at = datetime.now(timezone.utc)
    session.flush()
    recompute_transcript(session, transcript)
    session.commit()
    speaker = session.get(Speaker, segment.speaker_id) if segment.speaker_id else None
    return segment_out(segment, speaker)


@router.get("/transcripts/{transcript_id}/speakers", response_model=list[SpeakerOut])
def list_speakers(transcript_id: str, session: SessionDep) -> list[SpeakerOut]:
    _get_transcript(session, transcript_id)
    speakers = session.scalars(
        select(Speaker).where(Speaker.transcript_id == transcript_id).order_by(Speaker.label)
    )
    return [speaker_out(speaker) for speaker in speakers]


@router.patch("/speakers/{speaker_id}", response_model=SpeakerOut)
def patch_speaker(speaker_id: str, payload: SpeakerPatch, session: SessionDep) -> SpeakerOut:
    speaker = session.get(Speaker, speaker_id)
    if speaker is None:
        raise AppError("NOT_FOUND", "Спикер не найден", 404)
    if payload.display_name is not None:
        speaker.display_name = payload.display_name
    if payload.color is not None:
        speaker.color = payload.color
    session.commit()
    return speaker_out(speaker)


@router.post("/transcripts/{transcript_id}/speakers/merge", response_model=list[SpeakerOut])
def merge_speakers(
    transcript_id: str, payload: SpeakerMerge, session: SessionDep
) -> list[SpeakerOut]:
    _get_transcript(session, transcript_id)
    target = session.get(Speaker, payload.target_speaker_id)
    if target is None or target.transcript_id != transcript_id:
        raise AppError("NOT_FOUND", "Целевой спикер не найден", 404)
    if target.id in payload.source_speaker_ids:
        raise AppError("CONFLICT", "Нельзя слить спикера с самим собой")
    sources = list(
        session.scalars(
            select(Speaker).where(
                Speaker.id.in_(payload.source_speaker_ids),
                Speaker.transcript_id == transcript_id,
            )
        )
    )
    if len(sources) != len(payload.source_speaker_ids):
        raise AppError("VALIDATION_ERROR", "Часть спикеров не найдена в транскрипте")
    moved = list(
        session.scalars(
            select(Segment).where(Segment.speaker_id.in_([s.id for s in sources]))
        )
    )
    for segment in moved:
        segment.speaker_id = target.id
        target.total_speech_sec += segment.end_sec - segment.start_sec
        target.segment_count += 1
    for source in sources:
        session.delete(source)
    target.total_speech_sec = round(target.total_speech_sec, 2)
    transcript = _get_transcript(session, transcript_id)
    transcript.revision += 1
    session.commit()
    return list_speakers(transcript_id, session)


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/transcripts/{transcript_id}/search", response_model=SearchOut)
def search_transcript(
    transcript_id: str,
    session: SessionDep,
    q: str = Query(..., min_length=2),
    limit: int = Query(50, ge=1, le=200),
) -> SearchOut:
    _get_transcript(session, transcript_id)
    escaped = _escape_like(q.strip())
    stmt = (
        select(Segment)
        .where(
            Segment.transcript_id == transcript_id,
            Segment.text.ilike(f"%{escaped}%", escape="\\"),
        )
        .order_by(Segment.idx)
        .limit(limit)
    )
    speakers = _speaker_map(session, transcript_id)
    matches = []
    needle = q.strip().lower()
    for segment in session.scalars(stmt):
        lower = segment.text.lower()
        position = lower.find(needle)
        if position >= 0:
            start = max(0, position - 60)
            end = min(len(segment.text), position + len(needle) + 60)
            snippet = ("…" if start > 0 else "") + segment.text[start:end] + (
                "…" if end < len(segment.text) else ""
            )
        else:
            snippet = segment.text[:140]
        speaker = speakers.get(segment.speaker_id)
        matches.append(
            SearchMatch(
                segment_id=segment.id,
                idx=segment.idx,
                start_sec=segment.start_sec,
                end_sec=segment.end_sec,
                text=segment.text,
                snippet=snippet,
                speaker_label=(speaker.display_name or speaker.label) if speaker else None,
            )
        )
    return SearchOut(query=q, matches=matches, total=len(matches))


@router.get("/transcripts/{transcript_id}/export")
def export_transcript(
    transcript_id: str,
    session: SessionDep,
    format: Literal["txt", "srt", "vtt", "md", "json"] = "txt",
    include_speakers: bool = True,
) -> Response:
    transcript = _get_transcript(session, transcript_id)
    segments = list(
        session.scalars(
            select(Segment).where(Segment.transcript_id == transcript_id).order_by(Segment.idx)
        )
    )
    speakers = _speaker_map(session, transcript_id)
    payload = []
    for segment in segments:
        speaker = speakers.get(segment.speaker_id)
        payload.append(
            {
                "idx": segment.idx,
                "start": segment.start_sec,
                "end": segment.end_sec,
                "text": segment.text,
                "speaker_label": (speaker.display_name or speaker.label) if speaker else None,
                "words": json.loads(segment.words_json) if segment.words_json else None,
            }
        )
    audio = session.get(AudioFile, transcript.audio_file_id)
    content, media_type, filename = render(
        transcript,
        payload,
        format,
        include_speakers=include_speakers,
        title=audio.original_name if audio else None,
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
