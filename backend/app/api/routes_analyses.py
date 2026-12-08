from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import SessionDep
from app.config import Settings, get_settings
from app.core.errors import AppError
from app.core.security import verify_token
from app.db.base import utcnow
from app.db.models import Analysis, Transcript
from app.schemas.analyses import AnalysisError, AnalysisOut, AnalysisRequest
from app.summarization.providers import create_provider

router = APIRouter(tags=["analyses"], dependencies=[Depends(verify_token)])


def analysis_out(analysis: Analysis) -> AnalysisOut:
    result = None
    if analysis.result_json:
        try:
            result = json.loads(analysis.result_json)
        except ValueError:
            result = None
    error = None
    if analysis.error_code:
        error = AnalysisError(
            code=analysis.error_code, message=analysis.error_message or "Ошибка"
        )
    return AnalysisOut(
        id=analysis.id,
        transcript_id=analysis.transcript_id,
        kind=analysis.kind,
        status=analysis.status,
        provider=analysis.provider,
        model=analysis.model,
        prompt_version=analysis.prompt_version,
        attempts=analysis.attempts,
        input_tokens=analysis.input_tokens,
        output_tokens=analysis.output_tokens,
        result=result,
        error=error,
        created_at=analysis.created_at,
        started_at=analysis.started_at,
        finished_at=analysis.finished_at,
    )


def _get_transcript(session: Session, transcript_id: str) -> Transcript:
    transcript = session.get(Transcript, transcript_id)
    if transcript is None:
        raise AppError("NOT_FOUND", "Транскрипт не найден", 404)
    return transcript


@router.post(
    "/transcripts/{transcript_id}/analyses",
    response_model=list[AnalysisOut],
    status_code=202,
)
async def request_analyses(
    transcript_id: str,
    payload: AnalysisRequest,
    request: Request,
    session: SessionDep,
    settings: Settings = Depends(get_settings),
) -> list[AnalysisOut]:
    _get_transcript(session, transcript_id)

    provider = create_provider(settings, payload.provider, payload.model)
    health = await provider.health()
    if not health.get("reachable"):
        raise AppError(
            "LLM_UNAVAILABLE",
            "LLM недоступна. Запустите Ollama или настройте провайдера.",
            details={"provider": health.get("provider"), "error": health.get("error")},
        )
    if health.get("model_present") is False:
        raise AppError(
            "LLM_UNAVAILABLE",
            f"Модель {provider.model} не найдена в Ollama",
            details={"hint": f"ollama pull {provider.model}", "models": health.get("models")},
        )

    items: list[Analysis] = []
    for kind in payload.kinds:
        analysis = session.scalar(
            select(Analysis).where(
                Analysis.transcript_id == transcript_id, Analysis.kind == kind
            )
        )
        if analysis is None:
            analysis = Analysis(
                transcript_id=transcript_id,
                kind=kind,
                status="queued",
                provider=payload.provider or settings.llm_provider,
                model=payload.model or settings.llm_model,
            )
            session.add(analysis)
        elif analysis.status in ("queued", "running") and not payload.force:
            items.append(analysis)
            continue
        else:
            analysis.status = "queued"
            analysis.error_code = None
            analysis.error_message = None
            analysis.result_json = None
            analysis.provider = payload.provider or settings.llm_provider
            analysis.model = payload.model or settings.llm_model
            analysis.started_at = None
            analysis.finished_at = None
            analysis.created_at = utcnow()
        session.add(analysis)
        items.append(analysis)
    session.commit()

    for analysis in items:
        if analysis.status == "queued":
            request.app.state.analyzer.start(analysis.id)
    return [analysis_out(item) for item in items]


@router.get("/transcripts/{transcript_id}/analyses", response_model=list[AnalysisOut])
def list_analyses(transcript_id: str, session: SessionDep) -> list[AnalysisOut]:
    _get_transcript(session, transcript_id)
    analyses = session.scalars(
        select(Analysis)
        .where(Analysis.transcript_id == transcript_id)
        .order_by(Analysis.created_at)
    )
    return [analysis_out(item) for item in analyses]


@router.get("/analyses/{analysis_id}", response_model=AnalysisOut)
def get_analysis(analysis_id: str, session: SessionDep) -> AnalysisOut:
    analysis = session.get(Analysis, analysis_id)
    if analysis is None:
        raise AppError("NOT_FOUND", "Анализ не найден", 404)
    return analysis_out(analysis)


@router.post("/analyses/{analysis_id}/retry", response_model=AnalysisOut, status_code=202)
def retry_analysis(analysis_id: str, request: Request, session: SessionDep) -> AnalysisOut:
    analysis = session.get(Analysis, analysis_id)
    if analysis is None:
        raise AppError("NOT_FOUND", "Анализ не найден", 404)
    if analysis.status == "running":
        raise AppError("CONFLICT", "Анализ уже выполняется")
    analysis.status = "queued"
    analysis.error_code = None
    analysis.error_message = None
    analysis.started_at = None
    analysis.finished_at = None
    session.commit()
    request.app.state.analyzer.start(analysis.id)
    return analysis_out(analysis)
