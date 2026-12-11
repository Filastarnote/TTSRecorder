from __future__ import annotations

import asyncio
import hashlib
import logging
import shutil
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

from app.config import Settings
from app.core.errors import AppError
from app.db.session import SessionLocal
from app.services.asr_client import AsrClient

logger = logging.getLogger("gigam.live")

SAMPLE_RATE = 16000
BYTES_PER_SAMPLE = 2
BYTES_PER_SEC = SAMPLE_RATE * BYTES_PER_SAMPLE
DEDUP_MARGIN_SEC = 0.3
MIN_TAIL_SEC = 0.5

SendJson = Callable[[dict[str, Any]], Awaitable[None]]


@dataclass
class _Stream:
    session_id: str
    root: Path
    pcm_path: Path
    fh: Any
    buffer: bytearray = field(default_factory=bytearray)
    next_offset_sec: float = 0.0
    last_emitted_end: float = 0.0
    win_idx: int = 0
    seg_idx: int = 0
    queue: asyncio.Queue = field(default_factory=asyncio.Queue)
    worker: asyncio.Task | None = None
    asr_failed: bool = False
    stopping: bool = False
    send: SendJson | None = None


class LiveService:
    """Приём PCM-потока, нарезка окон, почти-онлайн распознавание.

    Аудио пишется одним файлом `audio.pcm` (Int16 LE, 16 kHz, mono) — он же
    источник для финализации. Окна режутся скользящими (с перекрытием) или по
    паузе речи; распознавание идёт через отдельную small-очередь ASR-сервиса.
    """

    def __init__(self, settings: Settings, asr: AsrClient) -> None:
        self._settings = settings
        self._asr = asr
        self._streams: dict[str, _Stream] = {}

    @property
    def window_bytes(self) -> int:
        return int(self._settings.live_window_sec * BYTES_PER_SEC)

    @property
    def overlap_bytes(self) -> int:
        return int(self._settings.live_overlap_sec * BYTES_PER_SEC)

    def active(self, session_id: str) -> bool:
        stream = self._streams.get(session_id)
        return stream is not None and not stream.stopping

    def attach_writer(self, session_id: str, send: SendJson | None) -> None:
        stream = self._streams.get(session_id)
        if stream is not None:
            stream.send = send

    # ------------------------------------------------------------------
    async def open_stream(self, session_id: str) -> _Stream:
        existing = self._streams.get(session_id)
        if existing is not None and not existing.stopping:
            return existing
        root = self._settings.data_path / "live" / session_id
        root.mkdir(parents=True, exist_ok=True)
        pcm_path = root / "audio.pcm"
        if not pcm_path.exists():
            pcm_path.touch()
        size = pcm_path.stat().st_size
        fh = pcm_path.open("ab")
        stream = _Stream(
            session_id=session_id,
            root=root,
            pcm_path=pcm_path,
            fh=fh,
            next_offset_sec=size / BYTES_PER_SEC,
            last_emitted_end=size / BYTES_PER_SEC,
        )
        stream.worker = asyncio.create_task(
            self._worker(stream), name=f"live-{session_id}"
        )
        self._streams[session_id] = stream
        return stream

    async def append_audio(self, session_id: str, data: bytes) -> None:
        stream = self._streams.get(session_id)
        if stream is None or stream.stopping or not data:
            return
        stream.fh.write(data)
        stream.buffer += data
        while len(stream.buffer) >= self.window_bytes:
            self._cut_window(stream, self.window_bytes, self.overlap_bytes)

    async def handle_pause(self, session_id: str) -> None:
        """Резка окна по паузе речи — хвост не копится неограниченно."""
        stream = self._streams.get(session_id)
        if stream is None or stream.stopping:
            return
        min_bytes = int(MIN_TAIL_SEC * BYTES_PER_SEC)
        if len(stream.buffer) >= min_bytes:
            self._cut_window(stream, len(stream.buffer), 0)

    def duration_sec(self, session_id: str) -> float:
        stream = self._streams.get(session_id)
        if stream is None:
            return 0.0
        return stream.pcm_path.stat().st_size / BYTES_PER_SEC

    async def limit_exceeded(self, session_id: str) -> bool:
        return self.duration_sec(session_id) > self._settings.live_max_sec

    # ------------------------------------------------------------------
    def _cut_window(self, stream: _Stream, length: int, overlap: int) -> None:
        chunk = bytes(stream.buffer[:length])
        start_offset = stream.next_offset_sec
        stream.buffer = stream.buffer[length - overlap :]
        stream.next_offset_sec += max(0, length - overlap) / BYTES_PER_SEC
        stream.win_idx += 1
        path = stream.root / f"win_{stream.win_idx:06d}.wav"
        with wave.open(str(path), "wb") as handle:
            handle.setnchannels(1)
            handle.setsampwidth(BYTES_PER_SAMPLE)
            handle.setframerate(SAMPLE_RATE)
            handle.writeframes(chunk)
        stream.queue.put_nowait(("window", path, start_offset))

    async def _worker(self, stream: _Stream) -> None:
        while True:
            kind, *args = await stream.queue.get()
            try:
                if kind == "window":
                    await self._recognize(stream, args[0], args[1])
                elif kind == "flush":
                    future = args[0]
                    self._flush_tail(stream)
                    if not future.done():
                        future.set_result(True)
                elif kind == "stop":
                    stream.fh.close()
                    return
            except asyncio.CancelledError:
                stream.fh.close()
                raise
            except Exception:  # noqa: BLE001
                logger.exception("Ошибка live-воркера сессии %s", stream.session_id)
            finally:
                stream.queue.task_done()

    def _flush_tail(self, stream: _Stream) -> None:
        min_bytes = int(MIN_TAIL_SEC * BYTES_PER_SEC)
        if len(stream.buffer) >= min_bytes:
            self._cut_window(stream, len(stream.buffer), 0)

    # ------------------------------------------------------------------
    async def _recognize(self, stream: _Stream, path: Path, offset_sec: float) -> None:
        relative = f"live/{stream.session_id}/{path.name}"
        try:
            result = await self._asr.recognize_segment(relative)
        except AppError as exc:
            path.unlink(missing_ok=True)
            if not stream.asr_failed:
                stream.asr_failed = True
                await self._send(stream, {"type": "degraded", "message": exc.message})
            return
        if stream.asr_failed:
            stream.asr_failed = False
            await self._send(stream, {"type": "recovered"})
        kept = [
            word
            for word in result.get("words", [])
            if offset_sec + float(word["end"]) > stream.last_emitted_end + DEDUP_MARGIN_SEC
        ]
        if not kept:
            path.unlink(missing_ok=True)
            return
        stream.last_emitted_end = max(
            stream.last_emitted_end, offset_sec + float(kept[-1]["end"])
        )
        start = round(offset_sec + float(kept[0]["start"]), 3)
        end = round(offset_sec + float(kept[-1]["end"]), 3)
        text = " ".join(str(word["text"]).strip() for word in kept).strip()
        if not text:
            path.unlink(missing_ok=True)
            return
        stream.seg_idx += 1
        self._persist(stream, stream.seg_idx, start, end, text)
        path.unlink(missing_ok=True)
        await self._send(
            stream,
            {
                "type": "segment",
                "idx": stream.seg_idx,
                "start_sec": start,
                "end_sec": end,
                "text": text,
            },
        )

    def _persist(
        self, stream: _Stream, idx: int, start: float, end: float, text: str
    ) -> None:
        from app.db.models import LiveSegment

        with SessionLocal() as db:
            segment = LiveSegment(
                session_id=stream.session_id,
                idx=idx,
                start_sec=start,
                end_sec=end,
                text=text,
                is_draft=True,
            )
            db.add(segment)
            db.commit()

    async def _send(self, stream: _Stream, payload: dict[str, Any]) -> None:
        if stream.send is None:
            return
        try:
            await stream.send(payload)
        except Exception:  # noqa: BLE001
            logger.debug("Не удалось отправить событие в WS", exc_info=True)

    # ------------------------------------------------------------------
    async def finalize_stream(self, session_id: str) -> float:
        """Останавливает приём, дообрабатывает хвост; возвращает длительность."""
        stream = self._streams.get(session_id)
        if stream is None:
            raise AppError(
                "LIVE_NOT_ACTIVE", "Аудиопоток сессии не открыт", status=409
            )
        stream.stopping = True
        loop = asyncio.get_running_loop()
        future: asyncio.Future = loop.create_future()
        stream.queue.put_nowait(("flush", future))
        await future
        stream.queue.put_nowait(("stop",))
        await stream.worker
        duration = stream.pcm_path.stat().st_size / BYTES_PER_SEC
        self._streams.pop(session_id, None)
        return duration

    async def abort_stream(self, session_id: str) -> None:
        stream = self._streams.get(session_id)
        if stream is None:
            return
        stream.stopping = True
        stream.queue.put_nowait(("stop",))
        if stream.worker is not None:
            await stream.worker
        self._streams.pop(session_id, None)


def build_session_wav(pcm_path: Path, wav_path: Path) -> tuple[float, int, str]:
    """Собирает WAV 16 kHz mono из накопленного PCM.

    Возвращает (длительность_сек, размер_wav, sha256_wav).
    """
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    with wave.open(str(wav_path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(BYTES_PER_SAMPLE)
        handle.setframerate(SAMPLE_RATE)
        with pcm_path.open("rb") as source:
            while True:
                part = source.read(1 << 20)
                if not part:
                    break
                handle.writeframes(part)
                digest.update(part)
    size = wav_path.stat().st_size
    duration = pcm_path.stat().st_size / BYTES_PER_SEC
    return duration, size, digest.hexdigest()


def remove_session_dir(session_dir: Path) -> None:
    shutil.rmtree(session_dir, ignore_errors=True)