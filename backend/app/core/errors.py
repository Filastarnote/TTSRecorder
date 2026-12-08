from __future__ import annotations

from typing import Any

STATUS_BY_CODE = {
    "VALIDATION_ERROR": 422,
    "UNAUTHORIZED": 401,
    "FORBIDDEN": 403,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "ACTIVE_JOBS": 409,
    "TERMINAL_STATE": 409,
    "NOT_READY": 409,
    "DUPLICATE_FILE": 409,
    "FILE_TOO_LARGE": 413,
    "UNSUPPORTED_MEDIA": 415,
    "RANGE_NOT_SATISFIABLE": 416,
    "RATE_LIMITED": 429,
    "PATH_FORBIDDEN": 400,
    "ASR_UNAVAILABLE": 503,
    "ASR_TIMEOUT": 504,
    "ASR_FAILED": 502,
    "LLM_UNAVAILABLE": 503,
    "LLM_TIMEOUT": 504,
    "LLM_INVALID_JSON": 502,
    "INTERNAL": 500,
}


class AppError(Exception):
    """Ошибка приложения с машинным кодом и HTTP-статусом."""

    def __init__(
        self,
        code: str,
        message: str,
        status: int | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status or STATUS_BY_CODE.get(code, 400)
        self.details = details or {}
