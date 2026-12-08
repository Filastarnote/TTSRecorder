from __future__ import annotations

import asyncio
import json
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from starlette.responses import StreamingResponse

from app.api.deps import SessionDep
from app.api.serializers import job_out, transcript_out
from app.core.errors import AppError
from app.core.security import verify_token
from app.db.base import utcnow
from app.db.models import AudioFile, Job, JobEvent, Transcript
from app.db.session import SessionLocal
from app.schemas.common import Page
from app.schemas.jobs import JobCreate, JobEventOut, JobOut
from app.schemas.transcripts import TranscriptOut

router = APIRouter(tags=["jobs"], dependencies=[Depends(verify_token)])
TERMINAL = {"done", "failed", "cancelled"}


@router.post("/jobs", response_model=list[JobOut], status_code=202)
async def create_jobs(payload: JobCreate, request: Request, session: SessionDep) -> list[JobOut]:
    created: list[Job] = []
    for audio_id in payload.audio_file_ids:
        audio = session.get(AudioFile, audio_id)
        if audio is None:
            raise AppError("NOT_FOUND", f"Аудиофайл {audio_id} не найден", 404)
        active = session.scalar(
            select(Job.id).where(
                Job.audio_file_id == audio_id, Job.status.notin_(TERMINAL)
            )
        )
        if active:
            raise AppError(
                "ACTIVE_JOBS",
                "Для этого файла уже есть незавершённая задача",
                details={"job_id": active},
            )
        job = Job(
            audio_file_id=audio_id,
            status="queued",
            stage="enqueued",
            progress=0,
            options_json=json.dumps(payload.options.model_dump(), ensure_ascii=False),
            asr_model=payload.model,
            diarization_enabled=payload.options.diarization,
            audio_duration_sec=audio.duration_sec,
        )
        session.add(job)
        session.flush()
        created.append(job)
    session.commit()
    for job in created:
        await request.app.state.queue.enqueue(job.id)
    return [job_out(session, session.get(Job, job.id)) for job in created]


@router.get("/jobs", response_model=Page[JobOut])
def list_jobs(
    session: SessionDep,
    status: str | None = None,
    audio_file_id: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> Page[JobOut]:
    stmt = select(Job)
    count_stmt = select(func.count()).select_from(Job)
    if status:
        stmt = stmt.where(Job.status == status)
        count_stmt = count_stmt.where(Job.status == status)
    if audio_file_id:
        stmt = stmt.where(Job.audio_file_id == audio_file_id)
        count_stmt = count_stmt.where(Job.audio_file_id == audio_file_id)
    stmt = stmt.order_by(Job.queued_at.desc()).limit(limit).offset(offset)
    items = [job_out(session, job) for job in session.scalars(stmt)]
    total = int(session.scalar(count_stmt) or 0)
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: str, session: SessionDep) -> JobOut:
    job = session.get(Job, job_id)
    if job is None:
        raise AppError("NOT_FOUND", "Задача не найдена", 404)
    return job_out(session, job)


@router.post("/jobs/{job_id}/cancel", response_model=JobOut)
async def cancel_job(job_id: str, request: Request, session: SessionDep) -> JobOut:
    job = session.get(Job, job_id)
    if job is None:
        raise AppError("NOT_FOUND", "Задача не найдена", 404)
    if job.status in TERMINAL:
        raise AppError("TERMINAL_STATE", "Задача уже завершена")
    job.cancel_requested = True
    if job.status == "queued":
        job.status = "cancelled"
        job.stage = "cancelled"
        job.finished_at = utcnow()
    session.add(
        JobEvent(job_id=job.id, type="cancel", status_to=job.status, message="Запрошена отмена")
    )
    session.commit()
    if job.asr_job_id and job.status != "cancelled":
        await request.app.state.asr.cancel(job.asr_job_id)
    return job_out(session, job)


@router.post("/jobs/{job_id}/retry", response_model=JobOut, status_code=202)
async def retry_job(job_id: str, request: Request, session: SessionDep) -> JobOut:
    job = session.get(Job, job_id)
    if job is None:
        raise AppError("NOT_FOUND", "Задача не найдена", 404)
    if job.status not in ("failed", "cancelled"):
        raise AppError("TERMINAL_STATE", "Повтор возможен только для failed/cancelled")
    transcript = session.scalar(select(Transcript).where(Transcript.job_id == job.id))
    if transcript is not None:
        session.delete(transcript)
    job.status = "queued"
    job.stage = "enqueued"
    job.progress = 0
    job.cancel_requested = False
    job.error_code = None
    job.error_message = None
    job.error_details_json = None
    job.asr_job_id = None
    job.asr_device = None
    job.started_at = None
    job.finished_at = None
    job.processing_sec = None
    job.rtf = None
    job.queued_at = utcnow()
    job.attempt += 1
    session.commit()
    await request.app.state.queue.enqueue(job.id)
    return job_out(session, job)


@router.get("/jobs/{job_id}/events", response_model=Page[JobEventOut])
def job_events(
    job_id: str,
    session: SessionDep,
    after_id: int = 0,
    limit: int = Query(200, ge=1, le=500),
) -> Page[JobEventOut]:
    if session.get(Job, job_id) is None:
        raise AppError("NOT_FOUND", "Задача не найдена", 404)
    stmt = (
        select(JobEvent)
        .where(JobEvent.job_id == job_id, JobEvent.id > after_id)
        .order_by(JobEvent.id)
        .limit(limit)
    )
    items = []
    for event in session.scalars(stmt):
        items.append(
            JobEventOut(
                id=event.id,
                type=event.type,
                status_from=event.status_from,
                status_to=event.status_to,
                progress=event.progress,
                message=event.message,
                payload=json.loads(event.payload_json) if event.payload_json else None,
                created_at=event.created_at,
            )
        )
    return Page(items=items, total=len(items), limit=limit, offset=after_id)


@router.get("/jobs/{job_id}/events/stream")
async def job_events_stream(job_id: str, request: Request) -> StreamingResponse:
    with SessionLocal() as check:
        if check.get(Job, job_id) is None:
            raise AppError("NOT_FOUND", "Задача не найдена", 404)

    async def generator():
        last_id = int(request.headers.get("last-event-id") or 0)
        while True:
            with SessionLocal() as db:
                job = db.get(Job, job_id)
                if job is None:
                    yield (
                        "data: "
                        + json.dumps({"type": "error", "code": "NOT_FOUND"}, ensure_ascii=False)
                        + "\n\n"
                    )
                    return
                events = list(
                    db.scalars(
                        select(JobEvent)
                        .where(JobEvent.job_id == job_id, JobEvent.id > last_id)
                        .order_by(JobEvent.id)
                    )
                )
                for event in events:
                    last_id = event.id
                    payload = {
                        "id": event.id,
                        "type": event.type,
                        "status": job.status,
                        "stage": job.stage,
                        "progress": job.progress,
                        "message": event.message,
                    }
                    yield (
                        f"id: {event.id}\n"
                        f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                    )
                terminal = job.status in TERMINAL
                if terminal:
                    yield (
                        "data: "
                        + json.dumps(
                            {"type": "done", "status": job.status, "progress": job.progress},
                            ensure_ascii=False,
                        )
                        + "\n\n"
                    )
                    return
            await asyncio.sleep(0.5)

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/jobs/{job_id}/transcript", response_model=TranscriptOut)
def job_transcript(job_id: str, session: SessionDep) -> TranscriptOut:
    job = session.get(Job, job_id)
    if job is None:
        raise AppError("NOT_FOUND", "Задача не найдена", 404)
    transcript = session.scalar(select(Transcript).where(Transcript.job_id == job_id))
    if transcript is None:
        raise AppError("NOT_READY", "Транскрипт ещё не готов")
    return transcript_out(transcript)
