from __future__ import annotations

from mcp.server import MCPServer

from app.client import BackendClient
from app.config import Settings
from app.tools.common import run_analysis


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.tool()
    async def summarize_transcript(
        transcript_id: str, style: str = "short", wait_seconds: int = 180
    ) -> dict:
        """Сделать резюме транскрипта.

        Args:
            transcript_id: Идентификатор транскрипта.
            style: short (кратко) или detailed (подробно).
            wait_seconds: Сколько ждать LLM.
        """
        kind = "short_summary" if style in ("short", "brief") else "detailed_summary"
        return await run_analysis(client, transcript_id, kind, wait_seconds)

    @mcp.tool()
    async def extract_key_points(transcript_id: str, wait_seconds: int = 180) -> dict:
        """Ключевые тезисы с таймкодами и важностью."""
        return await run_analysis(client, transcript_id, "key_points", wait_seconds)

    @mcp.tool()
    async def extract_action_items(transcript_id: str, wait_seconds: int = 180) -> dict:
        """Задачи и поручения: ответственные, сроки, приоритет."""
        return await run_analysis(client, transcript_id, "action_items", wait_seconds)

    @mcp.tool()
    async def analyze_meeting(transcript_id: str, wait_seconds: int = 240) -> dict:
        """Комплексный анализ встречи: участники, итоги, риски, следующие шаги."""
        return await run_analysis(client, transcript_id, "meeting_review", wait_seconds)

    @mcp.tool()
    async def structure_transcript(transcript_id: str, wait_seconds: int = 180) -> dict:
        """Смысловая структура транскрипта: разделы с таймкодами."""
        return await run_analysis(client, transcript_id, "structure", wait_seconds)
