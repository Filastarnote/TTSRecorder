from __future__ import annotations

import hmac
from pathlib import Path
from typing import Annotated

from fastapi import Depends, Header

from app.config import Settings, get_settings
from app.core.errors import AppError


def verify_token(
    authorization: Annotated[str | None, Header()] = None,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.api_token:
        raise AppError("INTERNAL", "API_TOKEN не настроен на сервере", 500)
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError("UNAUTHORIZED", "Требуется заголовок Authorization: Bearer <token>")
    token = authorization[7:].strip()
    if not hmac.compare_digest(token, settings.api_token):
        raise AppError("UNAUTHORIZED", "Неверный API-токен")


Auth = Depends(verify_token)


def safe_join(root: Path, relative: str) -> Path:
    """Безопасно резолвит относительный путь внутри root."""
    if not relative or relative.startswith(("/", "\\")) or "\x00" in relative:
        raise AppError("PATH_FORBIDDEN", "Некорректный относительный путь")
    root_resolved = root.resolve()
    candidate = (root_resolved / relative).resolve()
    if not candidate.is_relative_to(root_resolved):
        raise AppError("PATH_FORBIDDEN", "Путь выходит за пределы каталога данных")
    return candidate
