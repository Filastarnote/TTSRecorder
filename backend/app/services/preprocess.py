from __future__ import annotations

from pathlib import Path

from app.audio import ffmpeg
from app.config import Settings
from app.core.errors import AppError


def _wav_duration(path: Path) -> float | None:
    """Точная длительность WAV по числу кадров (заголовок всегда её содержит)."""
    import soundfile as sf

    try:
        info = sf.info(str(path))
    except Exception:  # noqa: BLE001
        return None
    if not info.samplerate:
        return None
    return info.frames / info.samplerate


async def prepare_audio(audio_id: str, original_path: Path, settings: Settings) -> dict:
    """Проверяет исходник и создаёт нормализованный WAV 16 kHz mono."""
    info = await ffmpeg.probe(original_path)
    duration = info.get("duration_sec")
    normalized_rel = f"normalized/{audio_id}.wav"
    normalized_abs = settings.data_path / normalized_rel

    if duration is None:
        # Браузерный MediaRecorder пишет WebM потоком: длительности в заголовке
        # нет. Нормализуем и считаем её по кадрам уже готового WAV.
        await ffmpeg.normalize(original_path, normalized_abs)
        duration = _wav_duration(normalized_abs)
        if duration is None:
            raise AppError("UNSUPPORTED_MEDIA", "Не удалось определить длительность аудио")
        info["duration_sec"] = duration

    if duration <= 0:
        raise AppError("UNSUPPORTED_MEDIA", "Аудиофайл пустой")
    if duration > settings.max_duration_sec:
        raise AppError(
            "VALIDATION_ERROR",
            f"Длительность {duration:.0f} с превышает лимит {settings.max_duration_sec:.0f} с",
        )

    if not normalized_abs.exists():
        await ffmpeg.normalize(original_path, normalized_abs)
    return {**info, "normalized_rel_path": normalized_rel}
