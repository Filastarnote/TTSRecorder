from __future__ import annotations

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from app.client import BackendClient
from app.config import Settings
from app.tools.common import paginate_text, wait_job


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.tool()
    async def get_transcription_status(job_id: str) -> dict:
        """Статус задачи: состояние, стадия, прогресс, ошибка, тайминги."""
        return await client.get_job(job_id)

    @mcp.tool()
    async def get_transcription_result(
        job_id: str, include_segments: bool = True, max_chars: int = 20000
    ) -> dict:
        """Результат задачи. Если ещё не готов — вернёт текущий статус.

        Args:
            job_id: Идентификатор задачи.
            include_segments: Добавить первые 200 сегментов с таймкодами.
            max_chars: Максимум символов текста.
        """
        job = await client.get_job(job_id)
        if job.get("status") != "done" or not job.get("transcript_id"):
            return {
                "status": job.get("status"),
                "stage": job.get("stage"),
                "progress": job.get("progress"),
                "error": job.get("error"),
                "hint": "Результат появится после завершения задачи",
            }
        transcript = await client.get_transcript(job["transcript_id"])
        text = paginate_text(transcript.get("full_text", ""), max_chars, 0)
        payload = {
            "job": job,
            "transcript": {**transcript, "full_text": text["text"]},
            "text": text,
        }
        if include_segments:
            payload["segments"] = await client.get_segments(
                job["transcript_id"], limit=200, offset=0
            )
        return payload

    @mcp.tool()
    async def list_transcription_jobs(
        status: str | None = None, limit: int = 20, offset: int = 0
    ) -> dict:
        """История задач распознавания.

        Args:
            status: Фильтр: queued/transcribing/diarizing/done/failed/cancelled.
            limit: Размер страницы.
            offset: Смещение.
        """
        return await client.list_jobs(status=status, limit=limit, offset=offset)

    @mcp.tool()
    async def cancel_transcription(job_id: str) -> dict:
        """Отменить задачу распознавания."""
        job = await client.cancel_job(job_id)
        return {"job": job, "cancelled": True}
