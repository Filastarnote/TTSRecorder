"""Smoke-тест MCP через официальный Python SDK.

Запуск (backend и MCP должны работать):
    set -a && source .env && set +a
    mcp-server/.venv/bin/python tests/mcp_smoke.py

Проверяет auth, список tools/resources/prompts, чтение транскрипта,
поиск, экспорт, ресурсы и запуск резюме через LLM.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

URL = os.environ.get("MCP_URL", "http://127.0.0.1:8200/mcp")
TOKEN = os.environ.get("MCP_TOKEN", "")

EXPECTED_TOOLS = {
    "list_audio_files", "upload_audio", "get_audio_info", "transcribe_audio",
    "transcribe_microphone_recording", "get_transcription_status",
    "get_transcription_result", "list_transcription_jobs", "cancel_transcription",
    "get_transcript", "search_transcript", "get_transcript_segments", "get_speakers",
    "export_transcript", "summarize_transcript", "extract_key_points",
    "extract_action_items", "analyze_meeting", "structure_transcript", "system_status",
}
EXPECTED_PROMPTS = {
    "meeting_protocol", "interview_analysis", "lecture_notes",
    "task_extraction", "audio_research",
}


def payload(result) -> dict:
    if getattr(result, "structured_content", None):
        return result.structured_content
    for item in result.content or []:
        text = getattr(item, "text", None)
        if text:
            try:
                return json.loads(text)
            except json.JSONDecodeError:
                return {"text": text}
    return {}


async def check_unauthorized() -> None:
    async with httpx2.AsyncClient(timeout=10) as http:
        response = await http.post(
            URL,
            headers={"Accept": "application/json, text/event-stream"},
            json={
                "jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {
                    "protocolVersion": "2025-06-18", "capabilities": {},
                    "clientInfo": {"name": "smoke", "version": "1"},
                },
            },
        )
    assert response.status_code == 401, f"ожидался 401, получен {response.status_code}"
    print("OK  auth: запрос без токена → 401")


async def main() -> int:
    if not TOKEN:
        print("MCP_TOKEN не задан: source .env перед запуском", file=sys.stderr)
        return 2
    await check_unauthorized()

    async with httpx2.AsyncClient(
        headers={"Authorization": f"Bearer {TOKEN}"}, timeout=300
    ) as http:
        async with Client(streamable_http_client(URL, http_client=http)) as client:
            tools = {tool.name for tool in (await client.list_tools()).tools}
            missing = EXPECTED_TOOLS - tools
            assert not missing, f"нет tools: {sorted(missing)}"
            print(f"OK  tools: {len(tools)}")

            prompts = {prompt.name for prompt in (await client.list_prompts()).prompts}
            assert prompts >= EXPECTED_PROMPTS, f"нет prompts: {EXPECTED_PROMPTS - prompts}"
            print(f"OK  prompts: {len(prompts)}")

            resources = {str(r.uri) for r in (await client.list_resources()).resources}
            assert {"audio://files", "transcripts://history"} <= resources
            templates = await client.list_resource_templates()
            print(f"OK  resources: {len(resources)} + templates: {len(templates.resource_templates)}")

            jobs = payload(await client.call_tool("list_transcription_jobs", {"limit": 50}))
            done = [
                item for item in jobs.get("items", [])
                if item.get("status") == "done" and item.get("transcript_id")
            ]
            assert done, "нет завершённых задач: сначала распознайте аудио"
            transcript = None
            for job in done:
                result = payload(await client.call_tool(
                    "get_transcription_result",
                    {"job_id": job["id"], "include_segments": True},
                ))
                candidate = result.get("transcript") or {}
                if (candidate.get("word_count") or 0) > 0:
                    transcript = candidate
                    break
            assert transcript, "среди завершённых задач нет непустого транскрипта"
            tid = transcript["id"]
            print(f"OK  transcript: {tid}, слов {transcript['word_count']}")

            text = payload(await client.call_tool(
                "get_transcript", {"transcript_id": tid, "max_chars": 5000}
            ))
            assert text["text"]["returned_chars"] > 0
            print(f"OK  get_transcript: {text['text']['returned_chars']} символов")

            segments = payload(await client.call_tool(
                "get_transcript_segments", {"transcript_id": tid, "limit": 10}
            ))
            assert segments.get("total", 0) >= 1
            print(f"OK  segments: {segments['total']}")

            speakers = payload(await client.call_tool("get_speakers", {"transcript_id": tid}))
            print(f"OK  speakers: {len(speakers.get('speakers', []))}")

            export = payload(await client.call_tool(
                "export_transcript", {"transcript_id": tid, "format": "srt"}
            ))
            assert export.get("content")
            print(f"OK  export srt: {export['content_chars']} символов")

            first_segment = (segments.get("items") or [{}])[0]
            query = (first_segment.get("text") or "и").split()[0]
            search = payload(await client.call_tool(
                "search_transcript", {"query": query, "transcript_id": tid, "limit": 5}
            ))
            print(f"OK  search «{query}»: {search.get('total', 0)} совпадений")

            status = payload(await client.call_tool("system_status", {"deep": True}))
            assert status.get("backend", {}).get("status") == "ok"
            print(f"OK  system_status: asr={bool(status.get('asr'))}, llm={bool(status.get('llm'))}")

            cap = await client.read_resource(f"transcript://{tid}/segments")
            assert cap.contents and cap.contents[0].text
            print(f"OK  resource segments: {len(cap.contents[0].text)} символов")

            prompt = await client.get_prompt("meeting_protocol", {"transcript_id": tid})
            assert prompt.messages
            print("OK  prompt meeting_protocol")

            summary = payload(await client.call_tool(
                "summarize_transcript",
                {"transcript_id": tid, "style": "short", "wait_seconds": 180},
            ))
            assert summary.get("status") in ("done", "running"), summary
            print(f"OK  summarize: {summary.get('status')}")

    print("\nMCP smoke: всё проверено")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
