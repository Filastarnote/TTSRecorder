from __future__ import annotations

from pathlib import Path

from app.config import Settings


def resolve_audio(settings: Settings, relative: str) -> Path:
    if not relative or relative.startswith(("/", "\\")) or "\x00" in relative:
        raise ValueError("Ожидается относительный путь")
    root = settings.data_path.resolve()
    candidate = (root / relative).resolve()
    if not candidate.is_relative_to(root):
        raise ValueError("Путь выходит за пределы каталога данных")
    if candidate.suffix.lower() != ".wav":
        raise ValueError("ASR принимает только WAV (backend нормализует аудио)")
    if not candidate.is_file():
        raise FileNotFoundError(f"Файл не найден: {relative}")
    return candidate
