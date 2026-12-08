from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

import httpx
from mcp.server.mcpserver.exceptions import ToolError

from app.config import Settings


class BackendClient:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._http = httpx.AsyncClient(
            base_url=settings.backend_url.rstrip("/"),
            timeout=httpx.Timeout(settings.request_timeout_sec, connect=10.0),
            headers={"Authorization": f"Bearer {settings.api_token}"},
        )

    async def close(self) -> None:
        await self._http.aclose()

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        try:
            response = await self._http.request(method, path, **kwargs)
        except httpx.ConnectError as exc:
            raise ToolError(
                f"BACKEND_UNAVAILABLE: backend недоступен по {self.settings.backend_url}"
            ) from exc
        except httpx.TimeoutException as exc:
            raise ToolError("TIMEOUT: backend не ответил вовремя") from exc
        if response.status_code >= 400:
            try:
                error = response.json().get("error", {})
                code = error.get("code", f"HTTP_{response.status_code}")
                message = error.get("message", response.text[:300])
            except ValueError:
                code, message = f"HTTP_{response.status_code}", response.text[:300]
            raise ToolError(f"{code}: {message}")
        if response.status_code == 204:
            return {}
        try:
            return response.json()
        except ValueError:
            return {"content": response.text}

    async def _text(self, method: str, path: str, **kwargs: Any) -> str:
        try:
            response = await self._http.request(method, path, **kwargs)
        except httpx.ConnectError as exc:
            raise ToolError(
                f"BACKEND_UNAVAILABLE: backend недоступен по {self.settings.backend_url}"
            ) from exc
        if response.status_code >= 400:
            raise ToolError(f"HTTP_{response.status_code}: {response.text[:300]}")
        return response.text

    # --- files ---------------------------------------------------------
    async def list_files(self, limit: int = 20, offset: int = 0) -> dict:
        return await self._request("GET", "/api/v1/files", params={"limit": limit, "offset": offset})

    async def get_file(self, audio_id: str) -> dict:
        return await self._request("GET", f"/api/v1/files/{audio_id}")

    async def upload_file(self, filename: str, content: bytes, mime: str) -> dict:
        return await self._request(
            "POST", "/api/v1/files", files={"files": (filename, content, mime)}
        )

    # --- jobs ----------------------------------------------------------
    async def create_jobs(
        self, audio_ids: list[str], *, diarization: bool = True, num_speakers: int | None = None,
        model: str = "v3_e2e_rnnt",
    ) -> list[dict]:
        return await self._request(
            "POST",
            "/api/v1/jobs",
            json={
                "audio_file_ids": audio_ids,
                "options": {"diarization": diarization, "num_speakers": num_speakers},
                "model": model,
            },
        )

    async def get_job(self, job_id: str) -> dict:
        return await self._request("GET", f"/api/v1/jobs/{job_id}")

    async def list_jobs(self, status: str | None = None, limit: int = 20, offset: int = 0) -> dict:
        params: dict[str, Any] = {"limit": limit, "offset": offset}
        if status:
            params["status"] = status
        return await self._request("GET", "/api/v1/jobs", params=params)

    async def cancel_job(self, job_id: str) -> dict:
        return await self._request("POST", f"/api/v1/jobs/{job_id}/cancel")

    async def job_transcript(self, job_id: str) -> dict:
        return await self._request("GET", f"/api/v1/jobs/{job_id}/transcript")

    # --- transcripts ---------------------------------------------------
    async def list_transcripts(self, limit: int = 50, offset: int = 0) -> dict:
        return await self._request(
            "GET", "/api/v1/transcripts", params={"limit": limit, "offset": offset}
        )

    async def get_transcript(self, transcript_id: str) -> dict:
        return await self._request("GET", f"/api/v1/transcripts/{transcript_id}")

    async def get_segments(self, transcript_id: str, **params: Any) -> dict:
        return await self._request(
            "GET", f"/api/v1/transcripts/{transcript_id}/segments", params=params
        )

    async def get_speakers(self, transcript_id: str) -> list[dict]:
        return await self._request("GET", f"/api/v1/transcripts/{transcript_id}/speakers")

    async def search(self, transcript_id: str, query: str, limit: int = 20) -> dict:
        return await self._request(
            "GET",
            f"/api/v1/transcripts/{transcript_id}/search",
            params={"q": query, "limit": limit},
        )

    async def export(self, transcript_id: str, fmt: str, include_speakers: bool = True) -> str:
        return await self._text(
            "GET",
            f"/api/v1/transcripts/{transcript_id}/export",
            params={"format": fmt, "include_speakers": include_speakers},
        )

    # --- analyses ------------------------------------------------------
    async def request_analyses(
        self, transcript_id: str, kinds: list[str], provider: str | None = None,
        model: str | None = None,
    ) -> list[dict]:
        payload: dict[str, Any] = {"kinds": kinds}
        if provider:
            payload["provider"] = provider
        if model:
            payload["model"] = model
        return await self._request(
            "POST", f"/api/v1/transcripts/{transcript_id}/analyses", json=payload
        )

    async def get_analysis(self, analysis_id: str) -> dict:
        return await self._request("GET", f"/api/v1/analyses/{analysis_id}")

    async def list_analyses(self, transcript_id: str) -> list[dict]:
        return await self._request("GET", f"/api/v1/transcripts/{transcript_id}/analyses")

    async def health(self) -> dict:
        return await self._request("GET", "/api/v1/health/deps")


def decode_base64(content_base64: str, max_bytes: int) -> bytes:
    if len(content_base64) > max_bytes * 4 // 3 + 1024:
        raise ToolError(f"VALIDATION_ERROR: файл больше лимита {max_bytes // 1024**2} MB")
    try:
        content = base64.b64decode(content_base64, validate=True)
    except Exception as exc:  # noqa: BLE001
        raise ToolError("VALIDATION_ERROR: content_base64 не является корректным base64") from exc
    if len(content) > max_bytes:
        raise ToolError(f"VALIDATION_ERROR: файл больше лимита {max_bytes // 1024**2} MB")
    return content


def read_inbox(path_value: str, inbox_dir: Path, max_bytes: int) -> tuple[str, bytes]:
    root = inbox_dir.resolve()
    candidate = (root / path_value).resolve()
    if not candidate.is_relative_to(root) or not candidate.is_file():
        raise ToolError(
            "PATH_FORBIDDEN: разрешены только файлы внутри data/inbox (без '..')"
        )
    if candidate.stat().st_size > max_bytes:
        raise ToolError(f"VALIDATION_ERROR: файл больше лимита {max_bytes // 1024**2} MB")
    return candidate.name, candidate.read_bytes()


MIME_BY_SUFFIX = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
    ".webm": "audio/webm",
    ".mp4": "audio/mp4",
    ".aac": "audio/aac",
}


def guess_mime(filename: str) -> str:
    return MIME_BY_SUFFIX.get(Path(filename).suffix.lower(), "application/octet-stream")
