from __future__ import annotations

import hmac
import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.api.deps import SessionDep
from app.config import get_settings
from app.core.errors import AppError
from app.core.security import verify_token
from app.db.base import utcnow
from app.db.models import AudioFile, Job, LiveSegment, LiveSession
from app.db.session import SessionLocal
from app.schemas.live import (
    FinalizeResult,
    LiveSessionCreate,
    LiveSessionDetail,
    LiveSessionOut,
    LiveSegmentOut,
)
from app.services.live import build_session_wav, remove_session_dir

logger = logging.getLogger("gigam.live")

router = APIRouter(tags=["live"], dependencies=[Depends(verify_token)])

DEFAULT_MODEL = "v3_e2e_rnnt"


def session_out(session: LiveSession) -> LiveSessionOut:
    return LiveSessionOut(
        id=session.id,
        title=session.title,
        status=session.status,
        duration_sec=session.duration_sec,
        num_speakers=session.num_speakers,
        diarization_enabled=session.diarization_enabled,
        job_id=session.job_id,
        error_message=session.error_message,
        created_at=session.created_at,
        updated_at=session.updated_at,
    )


@router.post("/live/sessions", response_model=LiveSessionOut, status_code=201)
def create_session(payload: LiveSessionCreate, session: SessionDep) -> LiveSession:
    live = LiveSession(
        title=payload.title or "Live-сессия",
        status="recording",
        num_speakers=payload.num_speakers,
        diarization_enabled=payload.diarization,
    )
    session.add(live)
    session.commit()
    session.refresh(live)
    return live


@router.get("/live/sessions", response_model=list[LiveSessionOut])
def list_sessions(
    session: SessionDep, limit: int = Query(50, ge=1, le=200)
) -> list[LiveSession]:
    stmt = select(LiveSession).order_by(LiveSession.created_at.desc()).limit(limit)
    return list(session.scalars(stmt))


@router.get("/live/sessions/{session_id}", response_model=LiveSessionDetail)
def get_session_detail(session_id: str, session: SessionDep) -> LiveSessionDetail:
    live = session.get(LiveSession, session_id)
    if live is None:
        raise AppError("NOT_FOUND", "Live-сессия не найдена", 404)
    segments = list(
        session.scalars(
            select(LiveSegment)
            .where(LiveSegment.session_id == session_id)
            .order_by(LiveSegment.idx)
        )
    )
    return LiveSessionDetail(
        session=session_out(live),
        segments=[
            LiveSegmentOut(
                idx=s.idx,
                start_sec=s.start_sec,
                end_sec=s.end_sec,
                text=s.text,
                is_draft=s.is_draft,
            )
            for s in segments
        ],
    )


@router.delete("/live/sessions/{session_id}", status_code=204)
async def delete_session(session_id: str, request: Request, session: SessionDep) -> None:
    live = session.get(LiveSession, session_id)
    if live is None:
        raise AppError("NOT_FOUND", "Live-сессия не найдена", 404)
    if live.status == "finalizing":
        raise AppError("TERMINAL_STATE", "Сессия сейчас финализируется")
    await request.app.state.live.abort_stream(session_id)
    remove_session_dir(request.app.state.settings.data_path / "live" / session_id)
    session.delete(live)
    session.commit()


@router.post("/live/sessions/{session_id}/finalize", response_model=FinalizeResult, status_code=202)
async def finalize_session(
    session_id: str, request: Request, session: SessionDep
) -> FinalizeResult:
    live = session.get(LiveSession, session_id)
    if live is None:
        raise AppError("NOT_FOUND", "Live-сессия не найдена", 404)
    if live.status != "recording":
        raise AppError(
            "TERMINAL_STATE",
            "Сессия уже не записывается",
            details={"status": live.status, "job_id": live.job_id},
        )
    live.status = "finalizing"
    session.commit()

    settings = request.app.state.settings
    live_service = request.app.state.live
    try:
        if live_service.active(session_id):
            duration = await live_service.finalize_stream(session_id)
        else:
            duration = await _duration_from_disk(settings, session_id)
    except AppError:
        # потока нет (например, после рестарта backend) — финализируем что есть на диске
        duration = await _duration_from_disk(settings, session_id)

    pcm_path = settings.data_path / "live" / session_id / "audio.pcm"
    if not pcm_path.exists() or duration <= 0:
        live.status = "failed"
        live.error_message = "Нет записанного аудио"
        session.commit()
        raise AppError("NOT_READY", "Для сессии нет записанного аудио")

    wav_rel = f"normalized/live_{session_id}.wav"
    wav_path = settings.data_path / wav_rel
    wav_duration, size, sha256 = build_session_wav(pcm_path, wav_path)

    audio = AudioFile(
        id=uuid.uuid4().hex[:32],
        original_name=f"{live.title}.wav",
        stored_rel_path=wav_rel,
        normalized_rel_path=wav_rel,
        mime_type="audio/wav",
        extension="wav",
        size_bytes=size,
        sha256=sha256,
        duration_sec=wav_duration,
        sample_rate=16000,
        channels=1,
        status="normalized",
    )
    session.add(audio)
    options = {"diarization": live.diarization_enabled, "language": "ru"}
    if live.num_speakers:
        options["num_speakers"] = live.num_speakers
    job = Job(
        audio_file_id=audio.id,
        status="queued",
        stage="enqueued",
        progress=0,
        options_json=json.dumps(options, ensure_ascii=False),
        asr_model=DEFAULT_MODEL,
        diarization_enabled=live.diarization_enabled,
        audio_duration_sec=wav_duration,
    )
    session.add(job)
    session.flush()
    live.duration_sec = wav_duration
    live.job_id = job.id
    live.status = "finalized"
    live.updated_at = utcnow()
    session.commit()
    await request.app.state.queue.enqueue(job.id)

    # PCM больше не нужен — WAV в normalized стал артефактом
    remove_session_dir(settings.data_path / "live" / session_id)
    return FinalizeResult(
        session_id=live.id, status=live.status, job_id=job.id, duration_sec=wav_duration
    )


async def _duration_from_disk(settings: Any, session_id: str) -> float:
    from app.services.live import BYTES_PER_SEC

    pcm_path = settings.data_path / "live" / session_id / "audio.pcm"
    if not pcm_path.exists():
        return 0.0
    return pcm_path.stat().st_size / BYTES_PER_SEC


def _ws_token_ok(websocket: WebSocket) -> bool:
    """Токен из query-параметра `token` либо заголовок Authorization.

    Браузерный WebSocket не умеет задавать заголовки сам, но nginx/Vite-прокси
    подставляют `Authorization: Bearer …` серверной стороне — для них достаточно
    заголовка; query-параметр остаётся для прямых подключений и тестов.
    """
    expected = get_settings().api_token
    if not expected:
        return False
    token = websocket.query_params.get("token")
    if token:
        return hmac.compare_digest(token, expected)
    header = websocket.headers.get("authorization", "")
    if header.startswith("Bearer "):
        return hmac.compare_digest(header[len("Bearer ") :], expected)
    return False


# Отдельный роутер: собственный токен-чек (query-параметр или заголовок),
# т.к. router-level Depends(verify_token) не вызывается для WebSocket-роутов.
ws_router = APIRouter(tags=["live"])


@ws_router.websocket("/live/sessions/{session_id}/stream")
async def stream_session(websocket: WebSocket, session_id: str) -> None:
    if not _ws_token_ok(websocket):
        await websocket.close(code=4401)
        return
    with SessionLocal() as db:
        live = db.get(LiveSession, session_id)
    if live is None:
        await websocket.close(code=4404)
        return
    if live.status != "recording":
        await websocket.close(code=4409)
        return
    await websocket.accept()
    live_service = websocket.app.state.live
    await live_service.open_stream(session_id)

    async def send_json(payload: dict[str, Any]) -> None:
        await websocket.send_json(payload)

    live_service.attach_writer(session_id, send_json)
    await send_json({"type": "ready", "session_id": session_id})

    async def reader() -> None:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                return
            if "bytes" in message and message["bytes"]:
                await live_service.append_audio(session_id, message["bytes"])
                if await live_service.limit_exceeded(session_id):
                    await send_json({"type": "limit_reached"})
            elif "text" in message and message["text"]:
                try:
                    control = json.loads(message["text"])
                except ValueError:
                    continue
                kind = control.get("type")
                if kind == "pause":
                    await live_service.handle_pause(session_id)
                elif kind == "ping":
                    await send_json({"type": "pong"})

    try:
        await reader()
    except WebSocketDisconnect:
        pass
    finally:
        live_service.attach_writer(session_id, None)