from __future__ import annotations

from mcp.server import MCPServer

from app.client import BackendClient
from app.config import Settings


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.tool()
    async def system_status(deep: bool = False) -> dict:
        """Доступность backend, ASR, LLM и диаризации.

        Args:
            deep: Проверить зависимости backend (ASR/LLM/диаризацию).
        """
        base = await client._request("GET", "/api/v1/health")
        deps = await client.health()
        result = {
            "status": deps.get("status"),
            "backend": base,
            "asr": deps.get("asr"),
            "llm": deps.get("llm"),
            "diarizer": deps.get("diarizer"),
        }
        if deep:
            result["dependencies"] = deps
        return result
