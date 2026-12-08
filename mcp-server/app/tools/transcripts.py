from __future__ import annotations

import json

from mcp.server import MCPServer

from app.client import BackendClient
from app.config import Settings
from app.tools.common import paginate_text


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.tool()
    async def get_transcript(
        transcript_id: str, max_chars: int = 50000, offset_chars: int = 0
    ) -> dict:
        """Полный текст транскрипта с пагинацией по символам.

        Args:
            transcript_id: Идентификатор транскрипта.
            max_chars: Максимум символов за вызов (1..200000).
            offset_chars: Смещение в символах.
        """
        transcript = await client.get_transcript(transcript_id)
        page = paginate_text(transcript.get("full_text", ""), max_chars, offset_chars)
        return {
            "transcript": {k: v for k, v in transcript.items() if k != "full_text"},
            "text": page,
        }

    @mcp.tool()
    async def search_transcript(
        query: str, transcript_id: str | None = None, limit: int = 20
    ) -> dict:
        """Поиск по транскриптам с таймкодами.

        Args:
            query: Строка поиска (минимум 2 символа).
            transcript_id: Искать в одном транскрипте (иначе по последним 50).
            limit: Максимум совпадений.
        """
        if len(query.strip()) < 2:
            raise ValueError("query должен содержать минимум 2 символа")
        if transcript_id:
            result = await client.search(transcript_id, query, limit=limit)
            return {"query": query, "matches": result.get("matches", []),
                    "total": result.get("total", 0)}
        history = await client.list_transcripts(limit=50, offset=0)
        matches: list[dict] = []
        for transcript in history.get("items", []):
            if len(matches) >= limit:
                break
            result = await client.search(transcript["id"], query, limit=limit - len(matches))
            for match in result.get("matches", []):
                matches.append({**match, "transcript_id": transcript["id"]})
        return {"query": query, "matches": matches[:limit], "total": len(matches)}

    @mcp.tool()
    async def get_transcript_segments(
        transcript_id: str,
        speaker_id: str | None = None,
        from_sec: float | None = None,
        to_sec: float | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict:
        """Реплики с таймкодами, спикерами и словами.

        Args:
            transcript_id: Идентификатор транскрипта.
            speaker_id: Фильтр по спикеру.
            from_sec: Начало диапазона, секунды.
            to_sec: Конец диапазона, секунды.
            limit: Размер страницы (≤500).
            offset: Смещение.
        """
        params: dict = {"limit": limit, "offset": offset}
        if speaker_id:
            params["speaker_id"] = speaker_id
        if from_sec is not None:
            params["from_sec"] = from_sec
        if to_sec is not None:
            params["to_sec"] = to_sec
        return await client.get_segments(transcript_id, **params)

    @mcp.tool()
    async def get_speakers(transcript_id: str) -> dict:
        """Список спикеров с суммарным временем речи и числом реплик."""
        speakers = await client.get_speakers(transcript_id)
        return {"transcript_id": transcript_id, "speakers": speakers}

    @mcp.tool()
    async def export_transcript(
        transcript_id: str, format: str = "txt", include_speakers: bool = True
    ) -> dict:
        """Экспорт транскрипта в txt/srt/vtt/md/json.

        Args:
            transcript_id: Идентификатор транскрипта.
            format: txt, srt, vtt, md или json.
            include_speakers: Включать имена спикеров.
        """
        if format not in ("txt", "srt", "vtt", "md", "json"):
            raise ValueError("format должен быть txt/srt/vtt/md/json")
        content = await client.export(transcript_id, format, include_speakers)
        limit = 256 * 1024
        truncated = len(content) > limit
        return {
            "transcript_id": transcript_id,
            "format": format,
            "content": content[:limit],
            "truncated": truncated,
            "content_chars": len(content),
        }
