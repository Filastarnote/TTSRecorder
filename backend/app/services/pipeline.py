from __future__ import annotations

import asyncio
import json
import logging
import time

from app.config import Settings
from app.core.errors import AppError
from app.db.base import utcnow
from app.db.models import AudioFile, Job, Segment, Speaker, Transcript
from app.db.session import SessionLocal
from app.services import diarization
from app.services.alignment import SPEAKER_COLORS, align
from app.services.asr_client import AsrClient
from app.services.events import add_event

logger = logging.getLogger("gigam.pipeline")

TERMINAL = {"done", "failed", "cancelled"}


class Pipeline:
    def __init__(self, settings: Settings, asr: AsrClient) -> None:
        self.settings = settings
        self.asr = asr

    async def run(self, job_id: str) -> None:
        started = time.perf_counter()
        try:
            await self._run_inner(job_id, started)
        except AppError as exc:
            self._mark_failed(job_id, exc.code, exc.message, exc.details)
        except Exception as exc:  # noqa: BLE001
            logger.exception("Задача %s упала", job_id)
            self._mark_failed(job_id, "INTERNAL", str(exc), {})

    # ------------------------------------------------------------------
    async def _run_inner(self, job_id: str, started: float) -> None:
        session = SessionLocal()
        try:
            job = session.get(Job, job_id)
            if job is None or job.status != "queued":
                return
            audio = session.get(AudioFile, job.audio_file_id)
            if audio is None:
                raise AppError("NOT_FOUND", "Аудиофайл задачи не найден", 404)
            options = json.loads(job.options_json or "{}")

            if job.cancel_requested:
                self._finish_cancelled(session, job)
                return

            job.status = "preprocessing"
            job.stage = "normalize"
            job.progress = 5
            job.started_at = utcnow()
            job.audio_duration_sec = audio.duration_sec
            add_event(session, job, status_to="preprocessing", progress=5, message="Подготовка аудио")
            session.commit()

            wav_path = self.settings.data_path / (audio.normalized_rel_path or "")
            if not audio.normalized_rel_path or not wav_path.exists():
                raise AppError("NOT_READY", "Нормализованный WAV отсутствует", 409)

            job.status = "transcribing"
            job.stage = "asr"
            job.progress = 8
            add_event(session, job, status_to="transcribing", progress=8, message="Распознавание речи")
            session.commit()

            asr_job_id = await self.asr.create_job(
                audio.normalized_rel_path, job.asr_model, word_timestamps=True
            )
            job.asr_job_id = asr_job_id
            session.commit()

            last_progress = 8
            while True:
                session.refresh(job)
                if job.cancel_requested:
                    await self.asr.cancel(asr_job_id)
                    self._finish_cancelled(session, job)
                    return
                status = await self.asr.status(asr_job_id)
                state = status.get("status")
                if state == "failed":
                    raise AppError(
                        "ASR_FAILED",
                        status.get("error") or "Распознавание завершилось ошибкой",
                        details={"asr_job_id": asr_job_id},
                    )
                if state == "cancelled":
                    self._finish_cancelled(session, job)
                    return
                progress = 8 + int(52 * float(status.get("progress") or 0) / 100)
                if progress > last_progress:
                    job.progress = min(progress, 60)
                    job.stage = f"asr:{status.get('stage') or 'running'}"
                    last_progress = progress
                    session.commit()
                if state == "done":
                    break
                await asyncio.sleep(self.settings.asr_poll_interval_sec)

            result = await self.asr.result(asr_job_id)
            job.asr_device = result.get("device")

            turns: list[dict] = []
            meta: dict = {"status": "disabled"}
            if job.diarization_enabled and self.settings.diarization_enabled:
                job.status = "diarizing"
                job.stage = "diarization"
                job.progress = 65
                add_event(session, job, status_to="diarizing", progress=65, message="Диаризация")
                session.commit()
                try:
                    turns = await diarization.diarize(
                        wav_path, self.settings, options.get("num_speakers")
                    )
                    meta = {"status": "ok", "turns": len(turns)}
                except diarization.DiarizationUnavailable as exc:
                    meta = {"status": "failed", "error": str(exc)}
                    logger.warning("Диаризация недоступна: %s", exc)
                except Exception as exc:  # noqa: BLE001
                    meta = {"status": "failed", "error": repr(exc)}
                    logger.exception("Диаризация упала")

            if job.cancel_requested:
                self._finish_cancelled(session, job)
                return

            job.status = "merging"
            job.stage = "merge"
            job.progress = 88
            add_event(session, job, status_to="merging", progress=88, message="Сборка транскрипта")
            session.commit()
        finally:
            session.close()

        await asyncio.to_thread(
            self._persist, job_id, result, turns, meta, time.perf_counter() - started
        )

    # ------------------------------------------------------------------
    def _mark_failed(
        self, job_id: str, code: str, message: str, details: dict | None = None
    ) -> None:
        session = SessionLocal()
        try:
            job = session.get(Job, job_id)
            if job is None or job.status in TERMINAL:
                return
            job.status = "failed"
            job.stage = "failed"
            job.progress = min(job.progress, 99)
            job.error_code = code
            job.error_message = message
            job.error_details_json = (
                json.dumps(details, ensure_ascii=False) if details else None
            )
            job.finished_at = utcnow()
            add_event(
                session, job, type="error", status_to="failed", message=message, payload=details
            )
            session.commit()
        finally:
            session.close()

    def _finish_cancelled(self, session, job: Job) -> None:
        if job.status in TERMINAL:
            return
        job.status = "cancelled"
        job.stage = "cancelled"
        job.finished_at = utcnow()
        add_event(session, job, type="cancel", status_to="cancelled", message="Отменено")
        session.commit()

    # ------------------------------------------------------------------
    def _persist(
        self,
        job_id: str,
        asr_result: dict,
        turns: list[dict],
        diar_meta: dict,
        processing_sec: float,
    ) -> None:
        session = SessionLocal()
        try:
            job = session.get(Job, job_id)
            if job is None or job.status == "cancelled":
                return
            audio = session.get(AudioFile, job.audio_file_id)
            if audio is None:
                raise AppError("NOT_FOUND", "Аудиофайл не найден", 404)

            raw_segments = asr_result.get("segments") or []
            if not raw_segments and asr_result.get("text"):
                raw_segments = [
                    {
                        "start": 0.0,
                        "end": float(audio.duration_sec or 0.0),
                        "text": asr_result["text"],
                        "words": [],
                    }
                ]
            aligned = align(raw_segments, turns)
            segments = aligned["segments"]
            labels: dict[int, str] = aligned["labels"]
            meta = {**aligned["meta"], **diar_meta}

            transcript = Transcript(
                job_id=job.id,
                audio_file_id=audio.id,
                language=json.loads(job.options_json or "{}").get("language", "ru"),
                model_name=job.asr_model,
                device=job.asr_device,
                diarization_meta_json=json.dumps(meta, ensure_ascii=False),
            )
            session.add(transcript)
            session.flush()

            speaker_ids: dict[int | None, str] = {}
            if labels:
                for index, speaker_key in enumerate(
                    sorted(labels, key=lambda key: int(labels[key].split("_")[-1]))
                ):
                    speaker = Speaker(
                        transcript_id=transcript.id,
                        label=labels[speaker_key],
                        display_name=f"Спикер {index + 1}",
                        color=SPEAKER_COLORS[index % len(SPEAKER_COLORS)],
                    )
                    session.add(speaker)
                    session.flush()
                    speaker_ids[speaker_key] = speaker.id
                if any(s.get("speaker") is None for s in segments):
                    unknown = Speaker(
                        transcript_id=transcript.id,
                        label="UNKNOWN",
                        display_name="Неизвестный",
                        color="#8A8F98",
                        is_unknown=True,
                    )
                    session.add(unknown)
                    session.flush()
                    speaker_ids[None] = unknown.id
            else:
                speaker = Speaker(
                    transcript_id=transcript.id,
                    label="SPEAKER_00" if diar_meta.get("status") == "disabled" else "UNKNOWN",
                    display_name="Спикер 1" if diar_meta.get("status") == "disabled" else "Неизвестный",
                    color=SPEAKER_COLORS[0] if diar_meta.get("status") == "disabled" else "#8A8F98",
                    is_unknown=diar_meta.get("status") != "disabled",
                )
                session.add(speaker)
                session.flush()
                speaker_ids[None] = speaker.id

            aggregates: dict[str | None, list[float]] = {}
            fallback_id = next(iter(speaker_ids.values()), None)
            for index, segment in enumerate(segments):
                speaker_id = speaker_ids.get(segment.get("speaker")) or fallback_id
                words = segment.get("words") or []
                session.add(
                    Segment(
                        transcript_id=transcript.id,
                        speaker_id=speaker_id,
                        idx=index,
                        start_sec=round(float(segment["start"]), 3),
                        end_sec=round(float(segment["end"]), 3),
                        text=str(segment["text"]).strip(),
                        words_json=json.dumps(words, ensure_ascii=False) if words else None,
                    )
                )
                bucket = aggregates.setdefault(speaker_id, [0.0, 0])
                bucket[0] += max(0.0, float(segment["end"]) - float(segment["start"]))
                bucket[1] += 1

            for speaker_id, (seconds, count) in aggregates.items():
                speaker = session.get(Speaker, speaker_id) if speaker_id else None
                if speaker is not None:
                    speaker.total_speech_sec = round(seconds, 2)
                    speaker.segment_count = count

            full_text = " ".join(
                str(item["text"]).strip() for item in segments if str(item["text"]).strip()
            )
            transcript.full_text = full_text
            transcript.word_count = len(full_text.split())
            transcript.char_count = len(full_text)
            transcript.segment_count = len(segments)

            duration = float(audio.duration_sec or 0.0)
            job.status = "done"
            job.stage = "done"
            job.progress = 100
            job.processing_sec = round(processing_sec, 2)
            job.rtf = round(processing_sec / duration, 4) if duration else None
            job.finished_at = utcnow()
            add_event(
                session,
                job,
                status_to="done",
                progress=100,
                message="Готово",
                payload={"transcript_id": transcript.id, "segments": len(segments)},
            )
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()
