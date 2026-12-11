from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import (
    routes_analyses,
    routes_files,
    routes_health,
    routes_jobs,
    routes_live,
    routes_transcripts,
)
from app.config import get_settings
from app.core.errors import AppError
from app.core.logging import RequestLogMiddleware, configure_logging
from app.db.session import init_db
from app.services.asr_client import AsrClient
from app.services.job_queue import JobQueue, recover_interrupted
from app.services.live import LiveService
from app.services.pipeline import Pipeline
from app.summarization.analyzer import Analyzer

logger = logging.getLogger("gigam")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    if not settings.api_token:
        raise RuntimeError("API_TOKEN не задан: сгенерируйте токены (make tokens)")
    configure_logging()
    settings.ensure_dirs()
    init_db()
    recover_interrupted()

    asr = AsrClient(settings)
    queue = JobQueue(settings, Pipeline(settings, asr))
    queue.start()
    app.state.settings = settings
    app.state.asr = asr
    app.state.queue = queue
    app.state.analyzer = Analyzer(settings)
    app.state.live = LiveService(settings, asr)
    logger.info("Backend готов: data=%s, asr=%s", settings.data_path, settings.asr_url)
    try:
        yield
    finally:
        await queue.stop()
        await asr.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="GigaM Audio", version=settings.version, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID", "Content-Range", "Accept-Ranges", "ETag"],
    )
    app.add_middleware(RequestLogMiddleware)

    for router in (
        routes_health.router,
        routes_files.router,
        routes_jobs.router,
        routes_transcripts.router,
        routes_analyses.router,
        routes_live.router,
    ):
        app.include_router(router, prefix="/api/v1")
    app.include_router(routes_live.ws_router, prefix="/api/v1")

    @app.exception_handler(AppError)
    async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "details": jsonable_encoder(exc.details),
                    "request_id": request.headers.get("X-Request-ID"),
                }
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Некорректный запрос",
                    "details": {"errors": jsonable_encoder(exc.errors())[:10]},
                    "request_id": request.headers.get("X-Request-ID"),
                }
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Необработанная ошибка на %s", request.url.path)
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL",
                    "message": "Внутренняя ошибка сервера",
                    "details": {},
                    "request_id": request.headers.get("X-Request-ID"),
                }
            },
        )

    @app.get("/")
    def root() -> dict:
        return {"name": "GigaM Audio", "version": settings.version, "docs": "/docs"}

    return app


app = create_app()
