from __future__ import annotations

from mcp.server import MCPServer

from app.client import BackendClient
from app.config import Settings
from app.tools import analysis, audio, jobs, system, transcripts


def register_all(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    audio.register(mcp, client, settings)
    jobs.register(mcp, client, settings)
    transcripts.register(mcp, client, settings)
    analysis.register(mcp, client, settings)
    system.register(mcp, client, settings)
