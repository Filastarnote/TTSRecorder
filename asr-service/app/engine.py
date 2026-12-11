from __future__ import annotations

import logging
import os
import shutil
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import psutil
import torch

from app.config import PROJECT_ROOT, Settings
from app.paths import resolve_audio

logger = logging.getLogger("gigam.asr")


class EngineCancelled(Exception):
    pass


@dataclass
class JobState:
    id: str
    path: str
    model: str
    word_timestamps: bool = True
    status: str = "queued"
    stage: str = "queued"
    progress: int = 0
    done_segments: int = 0
    total_segments: int = 0
    error: str | None = None
    result: dict[str, Any] | None = None
    cancel: threading.Event = field(default_factory=threading.Event)


def _unwrap(result: Any) -> Any:
    if isinstance(result, dict):
        for key in ("e2e", "raw"):
            if key in result:
                return result[key]
        return next(iter(result.values()))
    return result


def _words_of(result: Any) -> list[dict[str, float | str]]:
    return [
        {"text": w.text, "start": float(w.start), "end": float(w.end)}
        for w in (result.words or [])
    ]


class AsrEngine:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.device = self._pick_device()
        self.models: dict[str, Any] = {}
        self.load_times: dict[str, float] = {}
        self._lock = threading.Lock()
        self.selfcheck = "skipped"
        self._ensure_ffmpeg()
        started = time.perf_counter()
        self._load(settings.model_name)
        self.load_time_s = round(time.perf_counter() - started, 2)
        self._selfcheck()
        if self.selfcheck == "skipped":
            self._warmup()

    # ------------------------------------------------------------------
    def _pick_device(self) -> str:
        requested = (self.settings.device or "auto").lower()
        if requested == "cpu":
            return "cpu"
        if torch.backends.mps.is_available():
            return "mps"
        if requested == "mps":
            logger.warning("MPS недоступен, переключаюсь на CPU")
        return "cpu"

    def _ensure_ffmpeg(self) -> None:
        from imageio_ffmpeg import get_ffmpeg_exe

        executable = Path(get_ffmpeg_exe())
        bin_dir = self.settings.data_path / ".bin"
        bin_dir.mkdir(parents=True, exist_ok=True)
        link = bin_dir / "ffmpeg"
        if not link.exists():
            link.symlink_to(executable)
        if str(bin_dir) not in os.environ.get("PATH", "").split(":"):
            os.environ["PATH"] = f"{bin_dir}:{os.environ.get('PATH', '')}"

    def _load(self, name: str) -> Any:
        import gigaam

        with self._lock:
            if name in self.models:
                return self.models[name]
            started = time.perf_counter()
            model = gigaam.load_model(
                name, device=self.device, download_root=str(self.settings.models_path)
            )
            self.models[name] = model
            self.load_times[name] = round(time.perf_counter() - started, 2)
            logger.info("Модель %s загружена на %s за %.2f с", name, self.device, self.load_times[name])
            return model

    def _reload_cpu(self, reason: str) -> None:
        logger.warning("Перезагрузка модели на CPU: %s", reason)
        with self._lock:
            self.models.clear()
            self.load_times.clear()
            self.device = "cpu"
        self._load(self.settings.model_name)

    def _fixture(self) -> Path | None:
        candidates = [
            self.settings.selfcheck_wav,
            PROJECT_ROOT / "asr-service" / "fixtures" / "selfcheck.wav",
            PROJECT_ROOT / "data" / "inbox" / "example.wav",
        ]
        for candidate in candidates:
            if candidate and Path(candidate).is_file():
                return Path(candidate)
        return None

    def _selfcheck(self) -> None:
        fixture = self._fixture()
        if fixture is None:
            logger.warning("Selfcheck-фикстура не найдена, проверка устройства пропущена")
            return
        model = self.models[self.settings.model_name]
        try:
            text = _unwrap(model.transcribe(str(fixture), word_timestamps=False)).text
        except Exception as exc:  # noqa: BLE001
            if self.device == "mps":
                self._reload_cpu(f"ошибка MPS: {exc!r}")
                self.selfcheck = "cpu_fallback"
            else:
                logger.exception("Selfcheck упал")
                self.selfcheck = f"error: {exc}"
            return
        if text.strip():
            self.selfcheck = "ok"
            logger.info("Selfcheck ok: %.60s", text.strip())
            return
        if self.device == "mps":
            self._reload_cpu("пустой транскрипт на MPS")
            try:
                text = _unwrap(model.transcribe(str(fixture), word_timestamps=False)).text
            except Exception:  # noqa: BLE001
                self.selfcheck = "failed"
                return
            self.selfcheck = "cpu_fallback" if text.strip() else "failed"
        else:
            self.selfcheck = "empty"

    def _warmup(self) -> None:
        import soundfile as sf

        tmp_dir = self.settings.data_path / ".tmp"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        path = tmp_dir / "warmup.wav"
        sf.write(str(path), [0.0] * 16000, 16000, subtype="PCM_16")
        try:
            self.models[self.settings.model_name].transcribe(str(path))
        except Exception:  # noqa: BLE001
            logger.debug("Прогрев завершился без результата", exc_info=True)
        finally:
            path.unlink(missing_ok=True)
            if self.device == "mps":
                torch.mps.empty_cache()

    # ------------------------------------------------------------------
    def run(self, job: JobState) -> None:
        import soundfile as sf

        started = time.perf_counter()
        try:
            job.status = "running"
            job.stage = "loading_model"
            job.progress = 1
            model = self._load(job.model)
            path = resolve_audio(self.settings, job.path)
            duration = float(sf.info(str(path)).duration)
            job.stage = "transcribing"
            if duration <= 30.0:
                segments = self._single(model, path, duration, job)
            else:
                segments = self._longform(model, path, job)
            text = " ".join(segment["text"] for segment in segments).strip()
            job.result = {
                "job_id": job.id,
                "text": text,
                "segments": segments,
                "device": self.device,
                "model": job.model,
                "audio_duration_sec": round(duration, 3),
                "processing_sec": round(time.perf_counter() - started, 3),
            }
            job.status = "done"
            job.stage = "done"
            job.progress = 100
        except EngineCancelled:
            job.status = "cancelled"
            job.stage = "cancelled"
        except Exception as exc:  # noqa: BLE001
            logger.exception("ASR-задача %s упала", job.id)
            job.status = "failed"
            job.stage = "failed"
            job.error = str(exc)
        finally:
            if self.device == "mps":
                torch.mps.empty_cache()

    def _single(self, model: Any, path: Path, duration: float, job: JobState) -> list[dict]:
        result = _unwrap(model.transcribe(str(path), word_timestamps=job.word_timestamps))
        job.total_segments = 1
        job.done_segments = 1
        job.progress = 99
        return [
            {
                "start": 0.0,
                "end": round(duration, 3),
                "text": result.text.strip(),
                "words": _words_of(result) if job.word_timestamps else [],
            }
        ]

    def _longform(self, model: Any, path: Path, job: JobState) -> list[dict]:
        from gigaam.vad_utils import segment_audio_file
        import soundfile as sf

        vad_path = self.settings.models_path / "vad.ckpt"
        if not vad_path.exists():
            raise RuntimeError(f"VAD-модель не найдена: {vad_path}")
        chunks, boundaries = segment_audio_file(
            str(path), 16000, vad_model_path=str(vad_path), device=torch.device(self.device)
        )
        job.total_segments = len(chunks)
        if not chunks:
            job.progress = 99
            return []
        tmp_dir = self.settings.data_path / ".tmp" / job.id
        tmp_dir.mkdir(parents=True, exist_ok=True)
        segments: list[dict] = []
        try:
            for index, (chunk, (start, end)) in enumerate(zip(chunks, boundaries)):
                if job.cancel.is_set():
                    raise EngineCancelled
                chunk_path = tmp_dir / f"seg_{index:05d}.wav"
                sf.write(str(chunk_path), chunk.numpy(), 16000, subtype="PCM_16")
                result = _unwrap(
                    model.transcribe(str(chunk_path), word_timestamps=job.word_timestamps)
                )
                words = _words_of(result) if job.word_timestamps else []
                for word in words:
                    word["start"] = round(float(word["start"]) + start, 3)
                    word["end"] = round(float(word["end"]) + start, 3)
                segments.append(
                    {
                        "start": round(float(start), 3),
                        "end": round(float(end), 3),
                        "text": result.text.strip(),
                        "words": words,
                    }
                )
                job.done_segments = index + 1
                job.progress = max(1, int(99 * (index + 1) / len(chunks)))
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
        return segments

    # ------------------------------------------------------------------
    def transcribe_segment(self, path: str, word_timestamps: bool = True) -> dict[str, Any]:
        """Синхронное распознавание короткого окна (live-протокол).

        Отдельный от run() путь: без статусов JobState, с ограничением
        длительности окна и очисткой MPS-кэша после инференса.
        """
        import soundfile as sf

        started = time.perf_counter()
        model = self._load(self.settings.model_name)
        resolved = resolve_audio(self.settings, path)
        duration = float(sf.info(str(resolved)).duration)
        if duration > self.settings.segment_max_sec:
            raise ValueError(
                f"Окно {duration:.1f} с превышает лимит {self.settings.segment_max_sec:.0f} с"
            )
        try:
            if duration < 0.05:
                return {
                    "text": "",
                    "words": [],
                    "duration_sec": round(duration, 3),
                    "processing_sec": 0.0,
                    "device": self.device,
                }
            result = _unwrap(model.transcribe(str(resolved), word_timestamps=word_timestamps))
            text = (result.text or "").strip()
            if not text:
                return {
                    "text": "",
                    "words": [],
                    "duration_sec": round(duration, 3),
                    "processing_sec": round(time.perf_counter() - started, 3),
                    "device": self.device,
                }
            return {
                "text": text,
                "words": _words_of(result) if word_timestamps else [],
                "duration_sec": round(duration, 3),
                "processing_sec": round(time.perf_counter() - started, 3),
                "device": self.device,
            }
        finally:
            if self.device == "mps":
                torch.mps.empty_cache()

    # ------------------------------------------------------------------
    def health(self) -> dict[str, Any]:
        return {
            "status": "ok" if self.models else "loading",
            "model": self.settings.model_name,
            "model_loaded": bool(self.models),
            "device": self.device,
            "torch": torch.__version__,
            "load_time_s": self.load_time_s,
            "rss_mb": round(psutil.Process().memory_info().rss / 1024**2, 1),
            "selfcheck": self.selfcheck,
        }

    def models_info(self) -> list[dict[str, Any]]:
        names = ["v3_e2e_rnnt", "v3_e2e_ctc", "v3_ctc", "v3_rnnt", "v4_rnnt", "vad"]
        streaming = {"v4_rnnt", "multilingual_v2_rnnt"}
        return [
            {"name": name, "loaded": name in self.models, "supports_streaming": name in streaming}
            for name in names
        ]
