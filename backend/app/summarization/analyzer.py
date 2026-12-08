from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from pydantic import ValidationError
from sqlalchemy import select

from app.config import Settings
from app.core.errors import AppError
from app.db.base import utcnow
from app.db.models import Analysis, Segment, Speaker, Transcript
from app.db.session import SessionLocal
from app.summarization.prompts import (
    KIND_TITLES,
    build_messages,
    build_reduce_messages,
    build_repair_messages,
)
from app.summarization.providers import LLMProvider, create_provider
from app.summarization.schemas import KIND_MODELS

logger = logging.getLogger("gigam.analysis")

def _last_json_object(text: str) -> dict:
    """Ищет последний валидный JSON-объект (Qwen кладёт ответ в reasoning)."""
    decoder = json.JSONDecoder()
    best: tuple[int, dict] | None = None
    for index, char in enumerate(text):
        if char != "{":
            continue
        try:
            value, end = decoder.raw_decode(text[index:])
        except json.JSONDecodeError:
            continue
        if isinstance(value, dict) and (best is None or end + index > best[0]):
            best = (end + index, value)
    if best is None:
        raise ValueError("В ответе LLM не найден JSON-объект")
    return best[1]


def parse_json(content: str) -> dict:
    text = content.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        data = _last_json_object(text)
    if not isinstance(data, dict):
        raise ValueError("Ожидался JSON-объект")
    return data


def _filter_segment_ids(payload: Any, valid: set[int]) -> Any:
    if isinstance(payload, dict):
        result = {}
        for key, value in payload.items():
            if key == "segment_ids" and isinstance(value, list):
                result[key] = [item for item in value if isinstance(item, int) and item in valid]
            else:
                result[key] = _filter_segment_ids(value, valid)
        return result
    if isinstance(payload, list):
        return [_filter_segment_ids(item, valid) for item in payload]
    return payload


def _chunk_rows(rows: list[dict], chunk_tokens: int) -> list[list[dict]]:
    chunks: list[list[dict]] = []
    current: list[dict] = []
    size = 0
    for row in rows:
        cost = max(1, len(row["text"]) // 3)
        if current and size + cost > chunk_tokens:
            chunks.append(current)
            current, size = [], 0
        current.append(row)
        size += cost
    if current:
        chunks.append(current)
    return chunks


class Analyzer:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._semaphore = asyncio.Semaphore(max(1, settings.llm_concurrency))
        self._tasks: set[asyncio.Task] = set()

    async def health(self) -> dict[str, Any]:
        try:
            provider = create_provider(self.settings)
            return await provider.health()
        except AppError as exc:
            return {"provider": self.settings.llm_provider, "model": self.settings.llm_model,
                    "reachable": False, "error": exc.message}

    def start(self, analysis_id: str) -> None:
        task = asyncio.create_task(self.run(analysis_id), name=f"analysis:{analysis_id}")
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def run(self, analysis_id: str) -> None:
        session = SessionLocal()
        try:
            analysis = session.get(Analysis, analysis_id)
            if analysis is None or analysis.status in ("done",):
                return
            analysis.status = "running"
            analysis.started_at = utcnow()
            analysis.attempts += 1
            session.commit()

            transcript = session.get(Transcript, analysis.transcript_id)
            if transcript is None:
                raise AppError("NOT_FOUND", "Транскрипт не найден", 404)
            speakers = {
                speaker.id: (speaker.display_name or speaker.label)
                for speaker in session.scalars(
                    select(Speaker).where(Speaker.transcript_id == transcript.id)
                )
            }
            segments = list(
                session.scalars(
                    select(Segment)
                    .where(Segment.transcript_id == transcript.id)
                    .order_by(Segment.idx)
                )
            )
            if not segments:
                raise AppError("NOT_READY", "В транскрипте нет сегментов")
            rows = [
                {
                    "idx": seg.idx,
                    "start": seg.start_sec,
                    "text": seg.text,
                    "speaker": speakers.get(seg.speaker_id),
                }
                for seg in segments
            ]
            kind = analysis.kind
            provider_name = analysis.provider
            model_name = analysis.model
            prompt_version = analysis.prompt_version
        finally:
            session.close()

        provider: LLMProvider = create_provider(self.settings, provider_name, model_name)
        try:
            async with self._semaphore:
                payload, usage = await self._analyze(kind, rows, provider)
            valid_idx = {row["idx"] for row in rows}
            filtered = _filter_segment_ids(payload, valid_idx)
            model_cls = KIND_MODELS[kind]
            validated = model_cls.model_validate(filtered)
            result = validated.model_dump()
        except AppError as exc:
            self._store_failure(analysis_id, exc.code, exc.message)
            return
        except ValidationError as exc:
            self._store_failure(analysis_id, "LLM_INVALID_JSON", str(exc)[:1000])
            return
        except Exception as exc:  # noqa: BLE001
            logger.exception("Анализ %s упал", analysis_id)
            self._store_failure(analysis_id, "INTERNAL", repr(exc))
            return

        session = SessionLocal()
        try:
            analysis = session.get(Analysis, analysis_id)
            if analysis is None:
                return
            analysis.status = "done"
            analysis.result_json = json.dumps(result, ensure_ascii=False)
            analysis.input_tokens = usage.get("input_tokens")
            analysis.output_tokens = usage.get("output_tokens")
            analysis.error_code = None
            analysis.error_message = None
            analysis.prompt_version = prompt_version
            analysis.finished_at = utcnow()
            session.commit()
        finally:
            session.close()

    async def _analyze(
        self, kind: str, rows: list[dict], provider: LLMProvider
    ) -> tuple[dict, dict]:
        model_cls = KIND_MODELS[kind]
        schema = model_cls.model_json_schema()
        total_tokens = sum(max(1, len(row["text"]) // 3) for row in rows)
        budget = int(self.settings.llm_chunk_tokens * 0.6)
        usage = {"input_tokens": 0, "output_tokens": 0}

        def add_usage(response) -> None:  # noqa: ANN001
            usage["input_tokens"] += response.input_tokens or 0
            usage["output_tokens"] += response.output_tokens or 0

        if total_tokens <= budget or len(rows) < 8:
            payload, response = await self._call(
                provider, build_messages(kind, rows), schema, kind
            )
            add_usage(response)
            return payload, usage

        chunks = _chunk_rows(rows, self.settings.llm_chunk_tokens)
        partials: list[str] = []
        for index, chunk in enumerate(chunks, start=1):
            payload, response = await self._call(
                provider,
                build_messages(kind, chunk, part=index, total=len(chunks)),
                schema,
                kind,
            )
            add_usage(response)
            partials.append(json.dumps(payload, ensure_ascii=False))

        while len(partials) > 8:
            merged: list[str] = []
            for i in range(0, len(partials), 8):
                group = partials[i : i + 8]
                payload, response = await self._call(
                    provider, build_reduce_messages(kind, group), schema, kind
                )
                add_usage(response)
                merged.append(json.dumps(payload, ensure_ascii=False))
            partials = merged

        payload, response = await self._call(
            provider, build_reduce_messages(kind, partials), schema, kind
        )
        add_usage(response)
        return payload, usage

    async def _call(
        self, provider: LLMProvider, messages: list[dict], schema: dict, kind: str
    ):
        response = await provider.chat(messages, schema, max_tokens=8192)
        last_error = ""
        for attempt in range(3):
            try:
                return parse_json(response.content), response
            except (json.JSONDecodeError, ValueError) as exc:
                last_error = str(exc)
                if attempt == 2:
                    break
                repair = build_repair_messages(kind, response.content, last_error)
                response = await provider.chat(repair, schema, max_tokens=8192)
        raise AppError(
            "LLM_INVALID_JSON",
            f"LLM не вернула валидный JSON для «{KIND_TITLES[kind]}»: {last_error}",
            details={"raw": response.content[:4000]},
        )

    def _store_failure(self, analysis_id: str, code: str, message: str) -> None:
        session = SessionLocal()
        try:
            analysis = session.get(Analysis, analysis_id)
            if analysis is None:
                return
            analysis.status = "failed"
            analysis.error_code = code
            analysis.error_message = message[:2000]
            analysis.finished_at = utcnow()
            session.commit()
        finally:
            session.close()
