from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from app.config import Settings
from app.core.errors import AppError


@dataclass
class LLMResponse:
    content: str
    model: str
    input_tokens: int | None = None
    output_tokens: int | None = None


class LLMProvider(Protocol):
    name: str
    model: str

    async def chat(
        self, messages: list[dict[str, str]], schema: dict[str, Any] | None, *,
        temperature: float = 0.1, max_tokens: int = 4096,
    ) -> LLMResponse: ...

    async def health(self) -> dict[str, Any]: ...


class OllamaProvider:
    name = "ollama"

    def __init__(self, settings: Settings, model: str | None = None) -> None:
        self.model = model or settings.llm_model
        self._base = settings.ollama_url.rstrip("/")
        self._timeout = settings.llm_timeout_sec

    async def chat(
        self, messages: list[dict[str, str]], schema: dict[str, Any] | None, *,
        temperature: float = 0.1, max_tokens: int = 4096,
    ) -> LLMResponse:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "stream": False,
            "options": {"temperature": temperature, "num_predict": max_tokens},
        }
        if schema is not None:
            payload["format"] = schema
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            response = await self._post(client, payload)
            if response.status_code == 400 and schema is not None:
                payload["format"] = "json"
                response = await self._post(client, payload)
        if response.status_code >= 400:
            raise AppError(
                "LLM_UNAVAILABLE",
                f"Ollama вернул {response.status_code}",
                details={"body": response.text[:500], "hint": f"ollama pull {self.model}"},
            )
        data = response.json()
        return LLMResponse(
            content=data.get("message", {}).get("content", ""),
            model=data.get("model", self.model),
            input_tokens=data.get("prompt_eval_count"),
            output_tokens=data.get("eval_count"),
        )

    async def _post(self, client: httpx.AsyncClient, payload: dict) -> httpx.Response:
        try:
            return await client.post(f"{self._base}/api/chat", json=payload)
        except httpx.ConnectError as exc:
            raise AppError(
                "LLM_UNAVAILABLE",
                "Ollama недоступна. Запустите `ollama serve`.",
                details={"url": self._base},
            ) from exc
        except httpx.TimeoutException as exc:
            raise AppError("LLM_TIMEOUT", "Ollama не ответила вовремя") from exc

    async def health(self) -> dict[str, Any]:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                response = await client.get(f"{self._base}/api/tags")
            response.raise_for_status()
            models = [m.get("name") for m in response.json().get("models", [])]
            return {
                "provider": self.name,
                "model": self.model,
                "reachable": True,
                "model_present": self.model in models,
                "models": models,
            }
        except Exception as exc:  # noqa: BLE001
            return {
                "provider": self.name,
                "model": self.model,
                "reachable": False,
                "error": str(exc),
            }


class OpenAICompatibleProvider:
    name = "openai_compatible"

    def __init__(self, settings: Settings, model: str | None = None) -> None:
        self.model = model or settings.llm_model
        self._base = settings.openai_base_url.rstrip("/")
        self._key = settings.openai_api_key
        self._timeout = settings.llm_timeout_sec
        if not self._base:
            raise AppError("LLM_UNAVAILABLE", "OPENAI_BASE_URL не настроен")

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._key}"} if self._key else {}

    async def chat(
        self, messages: list[dict[str, str]], schema: dict[str, Any] | None, *,
        temperature: float = 0.1, max_tokens: int = 4096,
    ) -> LLMResponse:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if schema is not None:
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {"name": "analysis", "schema": schema, "strict": False},
            }
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            try:
                response = await client.post(
                    f"{self._base}/chat/completions", json=payload, headers=self._headers()
                )
                if response.status_code == 400 and schema is not None:
                    # Не все OpenAI-совместимые серверы знают json_schema.
                    payload["response_format"] = {"type": "json_object"}
                    response = await client.post(
                        f"{self._base}/chat/completions", json=payload, headers=self._headers()
                    )
                if response.status_code == 400 and schema is not None:
                    # LM Studio принимает только json_schema, поэтому последний
                    # вариант — без response_format, с инструкцией в промпте.
                    payload.pop("response_format", None)
                    response = await client.post(
                        f"{self._base}/chat/completions", json=payload, headers=self._headers()
                    )
            except httpx.ConnectError as exc:
                raise AppError(
                    "LLM_UNAVAILABLE",
                    "OpenAI-compatible endpoint недоступен",
                    details={"url": self._base},
                ) from exc
            except httpx.TimeoutException as exc:
                raise AppError("LLM_TIMEOUT", "LLM не ответила вовремя") from exc
        if response.status_code >= 400:
            raise AppError(
                "LLM_UNAVAILABLE",
                f"LLM вернула {response.status_code}",
                details={"body": response.text[:500]},
            )
        data = response.json()
        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        # У Qwen3 в LM Studio при включённом reasoning ответ приходит
        # в reasoning_content, а content остаётся пустым.
        content = message.get("content") or message.get("reasoning_content") or ""
        usage = data.get("usage") or {}
        return LLMResponse(
            content=content,
            model=data.get("model", self.model),
            input_tokens=usage.get("prompt_tokens"),
            output_tokens=usage.get("completion_tokens"),
        )

    async def health(self) -> dict[str, Any]:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                response = await client.get(f"{self._base}/models", headers=self._headers())
            if response.status_code >= 500:
                return {
                    "provider": self.name,
                    "model": self.model,
                    "reachable": False,
                    "error": f"HTTP {response.status_code}",
                }
            models = [
                item.get("id") for item in response.json().get("data", []) if item.get("id")
            ]
            return {
                "provider": self.name,
                "model": self.model,
                "reachable": True,
                "model_present": self.model in models,
                "models": models,
            }
        except Exception as exc:  # noqa: BLE001
            return {
                "provider": self.name,
                "model": self.model,
                "reachable": False,
                "error": str(exc),
            }


def create_provider(
    settings: Settings, provider: str | None = None, model: str | None = None
) -> LLMProvider:
    name = (provider or settings.llm_provider or "ollama").lower()
    if name == "ollama":
        return OllamaProvider(settings, model)
    if name in ("openai", "openai_compatible", "openai-compatible"):
        return OpenAICompatibleProvider(settings, model)
    if name in ("none", "disabled", ""):
        raise AppError(
            "LLM_UNAVAILABLE",
            "LLM-анализ отключён (LLM_PROVIDER=none)",
            details={"hint": "Укажите LLM_PROVIDER=openai_compatible (LM Studio) или ollama"},
        )
    raise AppError("LLM_UNAVAILABLE", f"Неизвестный LLM-провайдер: {name}")
