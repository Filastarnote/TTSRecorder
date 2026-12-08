from __future__ import annotations

import asyncio
import shutil
import subprocess
from pathlib import Path
from typing import Any

from app.core.errors import AppError


def _ffmpeg_exe() -> str:
    """Системный ffmpeg, иначе бинарник из imageio-ffmpeg."""
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as exc:  # noqa: BLE001
        raise AppError(
            "INTERNAL",
            "ffmpeg не найден. Установите ffmpeg или зависимость imageio-ffmpeg.",
        ) from exc


async def _run(cmd: list[str], timeout: float = 120) -> subprocess.CompletedProcess[bytes]:
    def _execute() -> subprocess.CompletedProcess[bytes]:
        return subprocess.run(cmd, capture_output=True, check=False, timeout=timeout)

    try:
        return await asyncio.to_thread(_execute)
    except FileNotFoundError as exc:
        raise AppError(
            "INTERNAL",
            "ffmpeg не найден. Установите ffmpeg или используйте Docker-образ backend.",
            500,
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise AppError("UNSUPPORTED_MEDIA", "ffmpeg не успел обработать файл") from exc


def _probe_sync(path: Path) -> dict[str, Any]:
    import av

    try:
        with av.open(str(path)) as container:
            streams = [s for s in container.streams if s.type == "audio"]
            if not streams:
                raise AppError("UNSUPPORTED_MEDIA", "В файле нет аудиодорожки")
            stream = streams[0]
            duration: float | None = None
            if container.duration:
                duration = float(container.duration) / av.time_base
            elif stream.duration and stream.time_base:
                duration = float(stream.duration * stream.time_base)
            context = stream.codec_context
            return {
                "duration_sec": duration,
                "sample_rate": int(context.sample_rate) if context.sample_rate else None,
                "channels": int(context.channels) if context.channels else None,
                "codec": context.name,
                "format_name": container.format.name if container.format else None,
            }
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise AppError(
            "UNSUPPORTED_MEDIA",
            "Не удалось прочитать аудиофайл",
            details={"error": str(exc)},
        ) from exc


async def probe(path: Path) -> dict[str, Any]:
    return await asyncio.to_thread(_probe_sync, path)


async def normalize(input_path: Path, output_path: Path) -> None:
    """Конвертирует входной файл в 16 kHz mono PCM s16le WAV."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    proc = await _run(
        [
            _ffmpeg_exe(), "-y", "-nostdin", "-i", str(input_path),
            "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
            str(output_path),
        ],
        timeout=1800,
    )
    if proc.returncode != 0 or not output_path.exists():
        raise AppError(
            "UNSUPPORTED_MEDIA",
            "Не удалось конвертировать аудио в WAV 16 kHz",
            details={"stderr": proc.stderr.decode(errors="replace")[-500:]},
        )
