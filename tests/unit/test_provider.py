from __future__ import annotations

import httpx
import pytest
import respx

from app.config import Settings
from app.summarization.analyzer import parse_json
from app.summarization.providers import OpenAICompatibleProvider


def _settings() -> Settings:
    return Settings(
        openai_base_url="http://llm.test/v1",
        openai_api_key="key",
        llm_model="qwen/test",
        llm_timeout_sec=5,
    )


@pytest.mark.asyncio
async def test_reasoning_content_is_used_when_content_empty() -> None:
    with respx.mock:
        respx.post("http://llm.test/v1/chat/completions").mock(
            return_value=httpx.Response(
                200,
                json={
                    "model": "qwen/test",
                    "choices": [
                        {"message": {"content": "", "reasoning_content": '{"ok": true}'}}
                    ],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5},
                },
            )
        )
        provider = OpenAICompatibleProvider(_settings())
        response = await provider.chat([{"role": "user", "content": "x"}], None)
    assert response.content == '{"ok": true}'
    assert response.input_tokens == 10


@pytest.mark.asyncio
async def test_schema_falls_back_to_no_response_format() -> None:
    with respx.mock:
        route = respx.post("http://llm.test/v1/chat/completions")
        route.side_effect = [
            httpx.Response(400, json={"error": "json_schema unsupported"}),
            httpx.Response(400, json={"error": "json_object unsupported"}),
            httpx.Response(
                200,
                json={"choices": [{"message": {"content": '{"answer": 1}'}}]},
            ),
        ]
        provider = OpenAICompatibleProvider(_settings())
        response = await provider.chat(
            [{"role": "user", "content": "x"}],
            {"type": "object", "properties": {"answer": {"type": "integer"}}},
        )
    assert response.content == '{"answer": 1}'
    assert route.call_count == 3
    last = route.calls[-1].request
    assert b"response_format" not in last.content


@pytest.mark.asyncio
async def test_health_reports_model_presence() -> None:
    with respx.mock:
        respx.get("http://llm.test/v1/models").mock(
            return_value=httpx.Response(
                200, json={"data": [{"id": "qwen/test"}, {"id": "other"}]}
            )
        )
        health = await OpenAICompatibleProvider(_settings()).health()
    assert health["reachable"] is True
    assert health["model_present"] is True
    assert health["models"] == ["qwen/test", "other"]


def test_parse_json_from_reasoning_with_prose() -> None:
    content = 'Сначала подумаю: {"черновик": true}.\nИтог:\n{"answer": 42}'
    assert parse_json(content) == {"answer": 42}


def test_parse_json_fenced() -> None:
    assert parse_json('```json\n{"ok": true}\n```') == {"ok": True}
