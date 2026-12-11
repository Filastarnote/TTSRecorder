from __future__ import annotations

from typing import Any

import httpx

from app.config import Settings
from app.core.errors import AppError


class AsrClient:
    def __init__(self, settings: Settings) -> None:
        self._base = settings.asr_url.rstrip("/")
        self._token = settings.asr_token
        self._client = httpx.AsyncClient(
            base_url=self._base,
            timeout=httpx.Timeout(connect=5.0, read=settings.asr_timeout_sec, write=30.0, pool=5.0),
            headers={"Authorization": f"Bearer {self._token}"} if self._token else {},
        )

    async def close(self) -> None:
        await self._client.aclose()

    async def _request(self, method: str, path: str, **kwargs: Any) -> dict:
        try:
            response = await self._client.request(method, path, **kwargs)
        except httpx.ConnectError as exc:
            raise AppError(
                "ASR_UNAVAILABLE",
                "ASR-сервис недоступен. Нативный ASR не запущен — выполните `make asr-start`.",
                details={"url": self._base, "hint": "make asr-start"},
            ) from exc
        except httpx.TimeoutException as exc:
            raise AppError("ASR_TIMEOUT", "ASR-сервис не ответил вовремя") from exc
        if response.status_code == 401:
            raise AppError("ASR_FAILED", "ASR отклонил токен (ASR_TOKEN)")
        if response.status_code >= 400:
            try:
                body = response.json()
            except ValueError:
                body = {"detail": response.text[:500]}
            raise AppError(
                "ASR_FAILED",
                f"ASR вернул ошибку {response.status_code}",
                details={"body": body},
            )
        return response.json()

    async def create_job(self, path: str, model: str, word_timestamps: bool = True) -> str:
        data = await self._request(
            "POST",
            "/v1/jobs",
            json={"path": path, "model": model, "word_timestamps": word_timestamps},
        )
        return data["job_id"]

    async def status(self, asr_job_id: str) -> dict:
        return await self._request("GET", f"/v1/jobs/{asr_job_id}")

    async def result(self, asr_job_id: str) -> dict:
        return await self._request("GET", f"/v1/jobs/{asr_job_id}/result")

    async def cancel(self, asr_job_id: str) -> None:
        try:
            await self._request("DELETE", f"/v1/jobs/{asr_job_id}")
        except AppError:
            pass

    async def recognize_segment(self, path: str, word_timestamps: bool = True) -> dict:
        """Синхронное распознавание короткого live-окна (WAV относительно DATA_DIR)."""
        return await self._request(
            "POST",
            "/v1/recognize/segment",
            json={"path": path, "word_timestamps": word_timestamps},
        )

    async def health(self) -> dict:
        return await self._request("GET", "/v1/health")
