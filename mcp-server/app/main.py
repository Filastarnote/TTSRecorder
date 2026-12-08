from __future__ import annotations

import hmac
import logging

import uvicorn
from mcp.server import MCPServer
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.client import BackendClient
from app.config import Settings
from app.prompts import register as register_prompts
from app.resources import register as register_resources
from app.tools import register_all

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s"
)
logger = logging.getLogger("gigam.mcp")

settings = Settings()
client = BackendClient(settings)

mcp = MCPServer(
    "gigam-audio",
    title="GigaM Audio",
    version="0.1.0",
    instructions=(
        "Локальный сервис распознавания и анализа русской речи на GigaAM-v3. "
        "Типовой сценарий: list_audio_files → transcribe_audio → "
        "get_transcription_status → get_transcription_result → summarize_transcript "
        "или analyze_meeting. Длинные задачи асинхронные: используйте job_id и статус."
    ),
    log_level="INFO",
)
register_all(mcp, client, settings)
register_resources(mcp, client, settings)
register_prompts(mcp, client, settings)


class BearerAuthMiddleware:
    """Проверка Authorization: Bearer для HTTP-транспорта."""

    def __init__(self, app: ASGIApp, token: str) -> None:
        self.app = app
        self.token = token

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and self.token:
            headers = {key.decode().lower(): value.decode() for key, value in scope["headers"]}
            provided = headers.get("authorization", "")
            if not hmac.compare_digest(provided, f"Bearer {self.token}"):
                response = JSONResponse({"error": "unauthorized"}, status_code=401)
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)


def main() -> None:
    if not settings.mcp_token:
        logger.warning("MCP_TOKEN не задан: HTTP-транспорт работает без аутентификации")
    if settings.transport == "stdio":
        mcp.run(transport="stdio")
        return
    app = mcp.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        max_request_body_size=settings.max_body_bytes,
        host=settings.host,
    )
    logger.info(
        "MCP Streamable HTTP на http://%s:%s/mcp (stateless, auth=%s)",
        settings.host, settings.port, bool(settings.mcp_token),
    )
    uvicorn.run(
        BearerAuthMiddleware(app, settings.mcp_token),
        host=settings.host,
        port=settings.port,
        log_level="info",
    )


if __name__ == "__main__":
    main()
