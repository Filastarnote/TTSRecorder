from __future__ import annotations

import asyncio
import logging
import uuid
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from app.config import Settings
from app.engine import AsrEngine, JobState
from app.paths import resolve_audio
from app.schemas import (
    HealthOut,
    JobCreated,
    JobRequest,
    JobResult,
    JobStatus,
    ModelInfo,
    SegmentRequest,
    SegmentResult,
)

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s"
)
logger = logging.getLogger("gigam.asr")

settings = Settings()
_engine: AsrEngine | None = None
_jobs: dict[str, JobState] = {}
_queue: asyncio.Queue[str] = asyncio.Queue()
_workers: list[asyncio.Task] = []
# Отдельная small-очередь для live-окон: короткие инференсы не копятся
# за длинными job'ами и не вытесняют их из основной очереди.
_segment_queue: asyncio.Queue[tuple[asyncio.Future, str]] = asyncio.Queue()
_segment_workers: list[asyncio.Task] = []


def engine() -> AsrEngine:
    if _engine is None:
        raise HTTPException(status_code=503, detail="ASR ещё не инициализирован")
    return _engine


def verify_token(authorization: Annotated[str | None, Header()] = None) -> None:
    if not settings.token:
        return
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Требуется Bearer-токен")
    import hmac

    if not hmac.compare_digest(authorization[7:].strip(), settings.token):
        raise HTTPException(status_code=401, detail="Неверный токен")


async def _worker() -> None:
    while True:
        job_id = await _queue.get()
        job = _jobs.get(job_id)
        try:
            if job is not None and job.status == "queued":
                await asyncio.to_thread(engine().run, job)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("Необработанная ошибка ASR-воркера")
        finally:
            _queue.task_done()


async def _segment_worker() -> None:
    while True:
        future, path = await _segment_queue.get()
        try:
            result = await asyncio.to_thread(engine().transcribe_segment, path)
            if not future.done():
                future.set_result(result)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Ошибка live-окна %s: %s", path, exc)
            if not future.done():
                future.set_exception(exc)
        finally:
            _segment_queue.task_done()


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _engine
    settings.data_path.mkdir(parents=True, exist_ok=True)
    logger.info("Загрузка GigaAM (%s) на устройстве %s", settings.model_name, settings.device)
    _engine = await asyncio.to_thread(AsrEngine, settings)
    for _ in range(max(1, settings.max_concurrency)):
        _workers.append(asyncio.create_task(_worker(), name="asr-worker"))
    _segment_workers.append(asyncio.create_task(_segment_worker(), name="asr-segment-worker"))
    yield
    for worker in _workers + _segment_workers:
        worker.cancel()
    await asyncio.gather(*(_workers + _segment_workers), return_exceptions=True)


app = FastAPI(title="GigaAM ASR service", version="0.1.0", lifespan=lifespan)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Ошибка запроса %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": str(exc)})


@app.post("/v1/jobs", response_model=JobCreated, dependencies=[Depends(verify_token)])
async def create_job(payload: JobRequest) -> JobCreated:
    if payload.model != settings.model_name:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Модель {payload.model!r} не загружена. "
                f"Доступна только {settings.model_name!r} (ASR_MODEL_NAME)."
            ),
        )
    try:
        resolve_audio(settings, payload.path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    job_id = uuid.uuid4().hex
    job = JobState(
        id=job_id, path=payload.path, model=payload.model,
        word_timestamps=payload.word_timestamps,
    )
    _jobs[job_id] = job
    await _queue.put(job_id)
    return JobCreated(job_id=job_id)


@app.get("/v1/jobs/{job_id}", response_model=JobStatus, dependencies=[Depends(verify_token)])
async def job_status(job_id: str) -> JobStatus:
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return JobStatus(
        job_id=job.id, status=job.status, stage=job.stage, progress=job.progress,
        done_segments=job.done_segments, total_segments=job.total_segments, error=job.error,
    )


@app.get("/v1/jobs/{job_id}/result", response_model=JobResult, dependencies=[Depends(verify_token)])
async def job_result(job_id: str) -> JobResult:
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    if job.status == "failed":
        raise HTTPException(status_code=500, detail=job.error or "Ошибка распознавания")
    if job.status != "done" or job.result is None:
        raise HTTPException(status_code=409, detail=f"Результат не готов (статус: {job.status})")
    return JobResult(**job.result)


@app.delete("/v1/jobs/{job_id}", dependencies=[Depends(verify_token)])
async def cancel_job(job_id: str) -> dict:
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    job.cancel.set()
    if job.status == "queued":
        job.status = "cancelled"
        job.stage = "cancelled"
    return {"job_id": job_id, "cancel_requested": True, "status": job.status}


@app.post(
    "/v1/recognize/segment",
    response_model=SegmentResult,
    dependencies=[Depends(verify_token)],
)
async def recognize_segment(payload: SegmentRequest) -> SegmentResult:
    """Синхронное распознавание короткого WAV-окна для live-протокола."""
    try:
        resolve_audio(settings, payload.path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    loop = asyncio.get_running_loop()
    future: asyncio.Future = loop.create_future()
    await _segment_queue.put((future, payload.path))
    try:
        result = await asyncio.wait_for(future, timeout=settings.segment_timeout_sec)
    except asyncio.TimeoutError as exc:
        raise HTTPException(
            status_code=504, detail="Превышено время ожидания распознавания окна"
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return SegmentResult(**result)


@app.get("/v1/health", response_model=HealthOut)
async def health() -> HealthOut:
    if _engine is None:
        raise HTTPException(status_code=503, detail="Модель ещё загружается")
    return HealthOut(**_engine.health())


@app.get("/v1/models", response_model=list[ModelInfo], dependencies=[Depends(verify_token)])
async def models() -> list[ModelInfo]:
    return [ModelInfo(**item) for item in engine().models_info()]
