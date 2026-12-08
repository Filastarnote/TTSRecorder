from __future__ import annotations

import time

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text

from app.config import Settings, get_settings
from app.core.security import verify_token
from app.db.session import SessionLocal
from app.schemas.health import AsrHealth, DiarizerHealth, HealthOut, LlmHealth
from app.services import diarization
from app.services.asr_client import AsrClient

router = APIRouter(tags=["health"])
STARTED = time.time()


def _db_status() -> str:
    try:
        with SessionLocal() as session:
            session.execute(text("SELECT 1"))
        return "ok"
    except Exception as exc:  # noqa: BLE001
        return f"error: {exc}"


@router.get("/health", response_model=HealthOut)
def health(settings: Settings = Depends(get_settings)) -> HealthOut:
    db_ok = _db_status()
    return HealthOut(
        status="ok" if db_ok == "ok" else "degraded",
        version=settings.version,
        uptime_sec=round(time.time() - STARTED, 1),
        db=db_ok,
    )


@router.get("/health/deps", response_model=HealthOut, dependencies=[Depends(verify_token)])
async def health_deps(request: Request, settings: Settings = Depends(get_settings)) -> HealthOut:
    asr: AsrClient = request.app.state.asr
    try:
        data = await asr.health()
        asr_health = AsrHealth(
            reachable=True,
            model_loaded=bool(data.get("model_loaded")),
            device=data.get("device"),
            model_name=data.get("model"),
            torch_version=data.get("torch"),
            load_time_s=data.get("load_time_s"),
        )
    except Exception as exc:  # noqa: BLE001
        asr_health = AsrHealth(reachable=False, error=str(exc))

    diar = DiarizerHealth(
        models_present=diarization.available(settings), session_ready=False
    )
    llm_health: LlmHealth | None = None
    try:
        data = await request.app.state.analyzer.health()
        llm_health = LlmHealth(
            provider=data.get("provider") or settings.llm_provider,
            model=data.get("model") or settings.llm_model,
            reachable=bool(data.get("reachable")),
            model_present=data.get("model_present"),
            models=data.get("models"),
            error=data.get("error"),
        )
    except Exception as exc:  # noqa: BLE001
        llm_health = LlmHealth(
            provider=settings.llm_provider, model=settings.llm_model,
            reachable=False, error=str(exc),
        )
    return HealthOut(
        status="ok" if asr_health.reachable else "degraded",
        version=settings.version,
        uptime_sec=round(time.time() - STARTED, 1),
        db=_db_status(),
        asr=asr_health,
        llm=llm_health,
        diarizer=diar,
    )
