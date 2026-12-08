from __future__ import annotations

import asyncio
import time
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError

from app.client import BackendClient

TERMINAL = {"done", "failed", "cancelled"}


async def wait_job(client: BackendClient, job_id: str, wait_seconds: float) -> dict:
    deadline = time.monotonic() + max(0.0, wait_seconds)
    job = await client.get_job(job_id)
    while job.get("status") not in TERMINAL and time.monotonic() < deadline:
        await asyncio.sleep(1.5)
        job = await client.get_job(job_id)
    return job


async def run_analysis(
    client: BackendClient, transcript_id: str, kind: str, wait_seconds: float
) -> dict[str, Any]:
    items = await client.request_analyses(transcript_id, [kind])
    if not items:
        raise ToolError("INTERNAL: backend не создал анализ")
    analysis = items[0]
    deadline = time.monotonic() + max(0.0, wait_seconds)
    while analysis.get("status") not in ("done", "failed") and time.monotonic() < deadline:
        await asyncio.sleep(2.0)
        analysis = await client.get_analysis(analysis["id"])
    if analysis.get("status") == "failed":
        error = analysis.get("error") or {}
        raise ToolError(f"{error.get('code', 'LLM_FAILED')}: {error.get('message', 'Анализ не удался')}")
    if analysis.get("status") == "done":
        return {
            "kind": kind,
            "status": "done",
            "analysis_id": analysis["id"],
            "result": analysis.get("result"),
            "usage": {
                "input_tokens": analysis.get("input_tokens"),
                "output_tokens": analysis.get("output_tokens"),
            },
        }
    return {
        "kind": kind,
        "status": analysis.get("status", "running"),
        "analysis_id": analysis["id"],
        "hint": "Анализ продолжается; повторите вызов позже или проверьте get_analysis",
    }


def paginate_text(text: str, max_chars: int, offset_chars: int) -> dict[str, Any]:
    if max_chars <= 0 or max_chars > 200_000:
        raise ToolError("VALIDATION_ERROR: max_chars должен быть в диапазоне 1..200000")
    start = max(0, offset_chars)
    end = start + max_chars
    chunk = text[start:end]
    return {
        "text": chunk,
        "offset_chars": start,
        "returned_chars": len(chunk),
        "total_chars": len(text),
        "truncated": end < len(text),
        "next_offset_chars": end if end < len(text) else None,
    }
