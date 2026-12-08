from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from app.config import Settings

logger = logging.getLogger("gigam.diarization")


class DiarizationUnavailable(RuntimeError):
    pass


def _config(settings: Settings, num_speakers: int | None):
    import sherpa_onnx

    seg_model = Path(settings.sherpa_seg_model)
    emb_model = Path(settings.sherpa_emb_model)
    if not seg_model.exists() or not emb_model.exists():
        raise DiarizationUnavailable(
            f"Модели диаризации не найдены: {seg_model} / {emb_model}"
        )
    return sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(
                model=str(seg_model)
            ),
        ),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(emb_model)),
        clustering=sherpa_onnx.FastClusteringConfig(
            num_clusters=num_speakers if num_speakers else -1,
            threshold=settings.diarization_cluster_threshold,
        ),
        min_duration_on=0.3,
        min_duration_off=0.5,
    )


def available(settings: Settings) -> bool:
    return Path(settings.sherpa_seg_model).exists() and Path(settings.sherpa_emb_model).exists()


def _run_sync(wav_path: Path, settings: Settings, num_speakers: int | None) -> list[dict]:
    import numpy as np
    import sherpa_onnx
    import soundfile as sf

    config = _config(settings, num_speakers)
    if not config.validate():
        raise DiarizationUnavailable("Некорректная конфигурация диаризации")
    audio, sample_rate = sf.read(str(wav_path), dtype="float32", always_2d=True)
    audio = audio[:, 0]
    if sample_rate != 16000:
        raise DiarizationUnavailable(f"Ожидался 16 kHz WAV, получено {sample_rate}")
    pipeline = sherpa_onnx.OfflineSpeakerDiarization(config)
    result = pipeline.process(np.ascontiguousarray(audio)).sort_by_start_time()
    return [
        {"start": float(r.start), "end": float(r.end), "speaker": int(r.speaker)}
        for r in result
        if r.end > r.start
    ]


async def diarize(
    wav_path: Path, settings: Settings, num_speakers: int | None = None
) -> list[dict]:
    return await asyncio.to_thread(_run_sync, wav_path, settings, num_speakers)
