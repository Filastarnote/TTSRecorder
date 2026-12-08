from __future__ import annotations

import json
from typing import Any

from app.db.models import Transcript


def _srt_time(seconds: float) -> str:
    seconds = max(0.0, seconds)
    hours, rest = divmod(seconds, 3600)
    minutes, rest = divmod(rest, 60)
    secs, millis = divmod(rest, 1)
    return f"{int(hours):02d}:{int(minutes):02d}:{int(secs):02d},{int(round(millis * 1000)):03d}"


def _vtt_time(seconds: float) -> str:
    return _srt_time(seconds).replace(",", ".")


def _speaker_name(segment: dict[str, Any]) -> str | None:
    speaker = segment.get("speaker_label")
    return speaker or None


def render(
    transcript: Transcript,
    segments: list[dict[str, Any]],
    fmt: str,
    *,
    include_speakers: bool = True,
    title: str | None = None,
) -> tuple[str, str, str]:
    """Возвращает (content, media_type, filename)."""
    title = title or "Транскрипт"
    if fmt == "txt":
        lines = []
        if include_speakers:
            for seg in segments:
                speaker = _speaker_name(seg)
                prefix = f"[{_srt_time(seg['start'])[:8]}] "
                lines.append(f"{prefix}{speaker + ': ' if speaker else ''}{seg['text']}")
        else:
            lines = [seg["text"] for seg in segments]
        return "\n".join(lines) + "\n", "text/plain; charset=utf-8", "transcript.txt"

    if fmt == "srt":
        blocks = []
        for number, seg in enumerate(segments, start=1):
            speaker = _speaker_name(seg) if include_speakers else None
            text = f"{speaker}: {seg['text']}" if speaker else seg["text"]
            blocks.append(
                f"{number}\n{_srt_time(seg['start'])} --> {_srt_time(seg['end'])}\n{text}\n"
            )
        return "\n".join(blocks), "application/x-subrip; charset=utf-8", "transcript.srt"

    if fmt == "vtt":
        blocks = ["WEBVTT", ""]
        for seg in segments:
            speaker = _speaker_name(seg) if include_speakers else None
            text = f"{speaker}: {seg['text']}" if speaker else seg["text"]
            cue = f"{_vtt_time(seg['start'])} --> {_vtt_time(seg['end'])}"
            if speaker:
                cue += f"\n<v {speaker}>"
                blocks.append(f"{cue}\n{seg['text']}\n")
            else:
                blocks.append(f"{cue}\n{text}\n")
        return "\n".join(blocks), "text/vtt; charset=utf-8", "transcript.vtt"

    if fmt == "md":
        lines = [f"# {title}", "", f"Модель: `{transcript.model_name}`, язык: `{transcript.language}`, "
                 f"слов: {transcript.word_count}", ""]
        current_speaker = object()
        for seg in segments:
            speaker = _speaker_name(seg) if include_speakers else None
            if include_speakers and speaker != current_speaker:
                current_speaker = speaker
                lines.append("")
                lines.append(f"**{speaker or 'Спикер'}**")
            stamp = _srt_time(seg["start"])[:8]
            lines.append(f"- `{stamp}` {seg['text']}")
        return "\n".join(lines) + "\n", "text/markdown; charset=utf-8", "transcript.md"

    if fmt == "json":
        payload = {
            "id": transcript.id,
            "job_id": transcript.job_id,
            "audio_file_id": transcript.audio_file_id,
            "language": transcript.language,
            "model_name": transcript.model_name,
            "device": transcript.device,
            "full_text": transcript.full_text,
            "word_count": transcript.word_count,
            "segment_count": transcript.segment_count,
            "revision": transcript.revision,
            "diarization_meta": json.loads(transcript.diarization_meta_json)
            if transcript.diarization_meta_json
            else None,
            "segments": [
                {
                    "idx": seg["idx"],
                    "start": seg["start"],
                    "end": seg["end"],
                    "text": seg["text"],
                    "speaker": seg.get("speaker_label"),
                    "words": seg.get("words"),
                }
                for seg in segments
            ],
        }
        return (
            json.dumps(payload, ensure_ascii=False, indent=2),
            "application/json; charset=utf-8",
            "transcript.json",
        )

    raise ValueError(f"Неизвестный формат экспорта: {fmt}")
