from __future__ import annotations

import hashlib
import re
import unicodedata
from pathlib import Path

from fastapi import UploadFile

from app.core.errors import AppError

_INVALID_CHARS = re.compile(r"[^0-9A-Za-zА-Яа-яЁё._ \-]")


def sanitize_filename(name: str) -> str:
    name = unicodedata.normalize("NFC", Path(name).name)
    name = _INVALID_CHARS.sub("_", name).strip(" .")
    if not name:
        name = "audio"
    return name[:180]


def validate_extension(filename: str, allowed: set[str]) -> str:
    suffix = Path(filename).suffix.lower().lstrip(".")
    if not suffix or suffix not in allowed:
        raise AppError(
            "UNSUPPORTED_MEDIA",
            f"Формат '.{suffix}' не поддерживается",
            details={"allowed": sorted(allowed)},
        )
    return suffix


async def save_upload(
    upload: UploadFile, dest_dir: Path, max_bytes: int
) -> tuple[Path, int, str]:
    dest_dir.mkdir(parents=True, exist_ok=True)
    filename = sanitize_filename(upload.filename or "audio")
    extension = Path(filename).suffix.lower().lstrip(".")
    target = dest_dir / f"original.{extension}"
    digest = hashlib.sha256()
    size = 0
    try:
        with target.open("wb") as handle:
            while True:
                chunk = await upload.read(1 << 20)
                if not chunk:
                    break
                size += len(chunk)
                if size > max_bytes:
                    raise AppError(
                        "FILE_TOO_LARGE",
                        f"Файл превышает лимит {max_bytes // (1024**2)} MB",
                    )
                digest.update(chunk)
                handle.write(chunk)
    except AppError:
        target.unlink(missing_ok=True)
        raise
    except Exception as exc:  # noqa: BLE001
        target.unlink(missing_ok=True)
        raise AppError("INTERNAL", "Не удалось сохранить файл", 500) from exc
    if size == 0:
        target.unlink(missing_ok=True)
        raise AppError("VALIDATION_ERROR", "Пустой файл")
    return target, size, digest.hexdigest()
