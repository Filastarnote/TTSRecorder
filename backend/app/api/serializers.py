from __future__ import annotations

import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import AudioFile, Job, Segment, Speaker, Transcript
from app.schemas.files import FileOut
from app.schemas.jobs import JobError, JobOut, JobTimings
from app.schemas.transcripts import SegmentOut, SpeakerOut, TranscriptOut


def file_out(audio: AudioFile) -> FileOut:
    return FileOut(
        id=audio.id,
        original_name=audio.original_name,
        mime_type=audio.mime_type,
        extension=audio.extension,
        codec=audio.codec,
        size_bytes=audio.size_bytes,
        sha256=audio.sha256,
        duration_sec=audio.duration_sec,
        sample_rate=audio.sample_rate,
        channels=audio.channels,
        status=audio.status,
        created_at=audio.created_at,
    )


def speaker_out(speaker: Speaker) -> SpeakerOut:
    return SpeakerOut(
        id=speaker.id,
        label=speaker.label,
        display_name=speaker.display_name,
        color=speaker.color,
        is_unknown=speaker.is_unknown,
        total_speech_sec=speaker.total_speech_sec,
        segment_count=speaker.segment_count,
    )


def segment_out(segment: Segment, speaker: Speaker | None) -> SegmentOut:
    words = None
    if segment.words_json:
        try:
            words = json.loads(segment.words_json)
        except ValueError:
            words = None
    return SegmentOut(
        id=segment.id,
        idx=segment.idx,
        start_sec=segment.start_sec,
        end_sec=segment.end_sec,
        text=segment.text,
        confidence=segment.confidence,
        is_edited=segment.is_edited,
        speaker=speaker_out(speaker) if speaker else None,
        words=words,
    )


def transcript_out(transcript: Transcript) -> TranscriptOut:
    meta = None
    if transcript.diarization_meta_json:
        try:
            meta = json.loads(transcript.diarization_meta_json)
        except ValueError:
            meta = None
    return TranscriptOut(
        id=transcript.id,
        job_id=transcript.job_id,
        audio_file_id=transcript.audio_file_id,
        language=transcript.language,
        model_name=transcript.model_name,
        device=transcript.device,
        full_text=transcript.full_text,
        word_count=transcript.word_count,
        char_count=transcript.char_count,
        segment_count=transcript.segment_count,
        revision=transcript.revision,
        diarization_meta=meta,
        created_at=transcript.created_at,
        updated_at=transcript.updated_at,
    )


def job_out(session: Session, job: Job) -> JobOut:
    transcript_id = session.scalar(select(Transcript.id).where(Transcript.job_id == job.id))
    error = None
    if job.error_code or job.error_message:
        details = {}
        if job.error_details_json:
            try:
                details = json.loads(job.error_details_json)
            except ValueError:
                details = {}
        error = JobError(
            code=job.error_code or "INTERNAL",
            message=job.error_message or "Ошибка",
            details=details,
        )
    return JobOut(
        id=job.id,
        audio_file_id=job.audio_file_id,
        status=job.status,
        stage=job.stage,
        progress=job.progress,
        cancel_requested=job.cancel_requested,
        attempt=job.attempt,
        options=json.loads(job.options_json or "{}"),
        asr_model=job.asr_model,
        asr_device=job.asr_device,
        diarization_enabled=job.diarization_enabled,
        transcript_id=transcript_id,
        error=error,
        timings=JobTimings(
            queued_at=job.queued_at,
            started_at=job.started_at,
            finished_at=job.finished_at,
            audio_duration_sec=job.audio_duration_sec,
            processing_sec=job.processing_sec,
            rtf=job.rtf,
        ),
    )
