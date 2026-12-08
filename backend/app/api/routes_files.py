from __future__ import annotations

import shutil
from typing import Annotated

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import SessionDep
from app.api.serializers import file_out
from app.config import Settings, get_settings
from app.core.http import range_response
from app.core.security import safe_join, verify_token
from app.core.errors import AppError
from app.db.models import AudioFile, Job, new_id
from app.schemas.common import DeleteResult, Page
from app.schemas.files import DuplicateRef, FileListOut, FileOut
from app.services.preprocess import prepare_audio
from app.services.storage import save_upload, sanitize_filename, validate_extension

router = APIRouter(tags=["files"], dependencies=[Depends(verify_token)])
TERMINAL = {"done", "failed", "cancelled"}


@router.post("/files", response_model=FileListOut, status_code=201)
async def upload_files(
    session: SessionDep,
    settings: Settings = Depends(get_settings),
    files: Annotated[list[UploadFile], File(description="Аудиофайлы (до 20)")] = ...,
) -> FileListOut:
    if len(files) > 20:
        raise AppError("VALIDATION_ERROR", "За один раз можно загрузить не более 20 файлов")
    items: list[FileOut] = []
    duplicates: list[DuplicateRef] = []
    for upload in files:
        filename = sanitize_filename(upload.filename or "audio")
        extension = validate_extension(filename, settings.allowed_ext_set)
        audio_id = new_id()
        dest_dir = settings.data_path / "uploads" / audio_id
        try:
            path, size, sha256 = await save_upload(upload, dest_dir, settings.upload_max_bytes)
            existing = session.scalar(
                select(AudioFile).where(AudioFile.sha256 == sha256).order_by(AudioFile.created_at)
            )
            if existing is not None:
                shutil.rmtree(dest_dir, ignore_errors=True)
                duplicates.append(
                    DuplicateRef(original_name=filename, existing_id=existing.id)
                )
                continue
            info = await prepare_audio(audio_id, path, settings)
            audio = AudioFile(
                id=audio_id,
                original_name=filename,
                stored_rel_path=f"uploads/{audio_id}/{path.name}",
                normalized_rel_path=info["normalized_rel_path"],
                mime_type=upload.content_type or "application/octet-stream",
                extension=extension,
                codec=info.get("codec"),
                size_bytes=size,
                sha256=sha256,
                duration_sec=info.get("duration_sec"),
                sample_rate=info.get("sample_rate"),
                channels=info.get("channels"),
                status="normalized",
            )
            session.add(audio)
            session.commit()
            items.append(file_out(audio))
        except AppError:
            shutil.rmtree(dest_dir, ignore_errors=True)
            normalized = settings.data_path / "normalized" / f"{audio_id}.wav"
            normalized.unlink(missing_ok=True)
            raise
        finally:
            await upload.close()
    return FileListOut(items=items, duplicates=duplicates)


@router.get("/files", response_model=Page[FileOut])
def list_files(
    session: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    q: str | None = None,
) -> Page[FileOut]:
    stmt = select(AudioFile)
    count_stmt = select(func.count()).select_from(AudioFile)
    if q:
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(AudioFile.original_name.ilike(pattern))
        count_stmt = count_stmt.where(AudioFile.original_name.ilike(pattern))
    stmt = stmt.order_by(AudioFile.created_at.desc()).limit(limit).offset(offset)
    items = [file_out(a) for a in session.scalars(stmt)]
    total = int(session.scalar(count_stmt) or 0)
    return Page(items=items, total=total, limit=limit, offset=offset)


@router.get("/files/{file_id}", response_model=FileOut)
def get_file(file_id: str, session: SessionDep) -> FileOut:
    audio = session.get(AudioFile, file_id)
    if audio is None:
        raise AppError("NOT_FOUND", "Аудиофайл не найден", 404)
    return file_out(audio)


@router.delete("/files/{file_id}", response_model=DeleteResult)
def delete_file(
    file_id: str,
    session: SessionDep,
    settings: Settings = Depends(get_settings),
    cascade: bool = False,
) -> DeleteResult:
    audio = session.get(AudioFile, file_id)
    if audio is None:
        raise AppError("NOT_FOUND", "Аудиофайл не найден", 404)
    active = session.scalar(
        select(func.count())
        .select_from(Job)
        .where(Job.audio_file_id == file_id, Job.status.notin_(TERMINAL))
    )
    if active and not cascade:
        raise AppError(
            "ACTIVE_JOBS",
            "У файла есть незавершённые задачи; используйте cascade=true для принудительного удаления",
        )
    session.delete(audio)
    session.commit()
    shutil.rmtree(settings.data_path / "uploads" / file_id, ignore_errors=True)
    (settings.data_path / "normalized" / f"{file_id}.wav").unlink(missing_ok=True)
    return DeleteResult(deleted=True, id=file_id)


def _audio_path(audio: AudioFile, settings: Settings):
    return safe_join(settings.data_path, audio.stored_rel_path)


@router.get("/files/{file_id}/content")
def file_content(file_id: str, request: Request, session: SessionDep, settings: Settings = Depends(get_settings)):
    audio = session.get(AudioFile, file_id)
    if audio is None:
        raise AppError("NOT_FOUND", "Аудиофайл не найден", 404)
    return range_response(
        _audio_path(audio, settings), request, audio.mime_type, audio.sha256
    )


@router.head("/files/{file_id}/content")
def file_head(file_id: str, request: Request, session: SessionDep, settings: Settings = Depends(get_settings)):
    audio = session.get(AudioFile, file_id)
    if audio is None:
        raise AppError("NOT_FOUND", "Аудиофайл не найден", 404)
    return range_response(
        _audio_path(audio, settings), request, audio.mime_type, audio.sha256
    )
