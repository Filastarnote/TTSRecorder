from __future__ import annotations

import json

from mcp.server import MCPServer

from app.client import BackendClient
from app.config import Settings


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.resource("audio://files", mime_type="application/json", name="Аудиофайлы")
    async def audio_files() -> str:
        """Список загруженных аудиофайлов."""
        data = await client.list_files(limit=100, offset=0)
        return json.dumps(data, ensure_ascii=False)

    @mcp.resource("transcripts://history", mime_type="application/json", name="История транскриптов")
    async def transcripts_history() -> str:
        """История транскриптов."""
        data = await client.list_transcripts(limit=100, offset=0)
        return json.dumps(data, ensure_ascii=False)

    @mcp.resource("transcript://{transcript_id}", mime_type="application/json", name="Транскрипт")
    async def transcript(transcript_id: str) -> str:
        """Транскрипт: метаданные и текст (до 50 000 символов)."""
        data = await client.get_transcript(transcript_id)
        text = data.get("full_text", "")
        payload = {
            **{k: v for k, v in data.items() if k != "full_text"},
            "text": text[:50000],
            "truncated": len(text) > 50000,
            "hint": "Полный текст и пагинация — tool get_transcript",
        }
        return json.dumps(payload, ensure_ascii=False)

    @mcp.resource(
        "transcript://{transcript_id}/summary", mime_type="application/json", name="Резюме"
    )
    async def transcript_summary(transcript_id: str) -> str:
        """Последнее краткое резюме транскрипта."""
        analyses = await client.list_analyses(transcript_id)
        summary = next(
            (a for a in analyses if a.get("kind") == "short_summary" and a.get("status") == "done"),
            None,
        )
        if summary is None:
            payload = {
                "status": "not_computed",
                "hint": "Вызовите tool summarize_transcript",
                "transcript_id": transcript_id,
            }
        else:
            payload = {
                "status": "done",
                "analysis_id": summary["id"],
                "result": summary.get("result"),
            }
        return json.dumps(payload, ensure_ascii=False)

    @mcp.resource(
        "transcript://{transcript_id}/segments", mime_type="application/json", name="Сегменты"
    )
    async def transcript_segments(transcript_id: str) -> str:
        """Первые 200 сегментов с таймкодами и спикерами."""
        data = await client.get_segments(transcript_id, limit=200, offset=0)
        return json.dumps(data, ensure_ascii=False)
