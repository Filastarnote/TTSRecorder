from __future__ import annotations

from statistics import mean
from typing import Any

SPEAKER_COLORS = [
    "#5B8DEF", "#E8833A", "#4FB286", "#C05FD6",
    "#D95F69", "#B8A037", "#3FA9C9", "#8A7BD6",
]


def _overlap(a_start: float, a_end: float, b_start: float, b_end: float) -> float:
    return max(0.0, min(a_end, b_end) - max(a_start, b_start))


def normalize_turns(turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    clean = [
        {"start": float(t["start"]), "end": float(t["end"]), "speaker": int(t["speaker"])}
        for t in turns
        if float(t["end"]) > float(t["start"])
    ]
    clean.sort(key=lambda t: (t["start"], t["end"]))
    merged: list[dict[str, Any]] = []
    for turn in clean:
        if (
            merged
            and turn["speaker"] == merged[-1]["speaker"]
            and turn["start"] <= merged[-1]["end"] + 0.05
        ):
            merged[-1]["end"] = max(merged[-1]["end"], turn["end"])
        else:
            merged.append(dict(turn))
    return merged


def _nearest_speaker(start: float, end: float, turns: list[dict[str, Any]]) -> int | None:
    center = (start + end) / 2
    best: tuple[float, int] | None = None
    for turn in turns:
        turn_center = (turn["start"] + turn["end"]) / 2
        distance = abs(turn_center - center)
        if best is None or distance < best[0]:
            best = (distance, turn["speaker"])
    if best is not None and best[0] <= 0.5:
        return best[1]
    return None


def speaker_for_interval(
    start: float,
    end: float,
    turns: list[dict[str, Any]],
    *,
    min_ratio: float = 0.3,
    min_abs: float = 0.15,
) -> int | None:
    duration = max(0.0, end - start)
    if duration <= 0 or not turns:
        return _nearest_speaker(start, end, turns) if turns else None
    best_overlap = 0.0
    best_speaker: int | None = None
    for turn in turns:  # уже отсортированы: при равенстве побеждает ранний turn
        overlap = _overlap(start, end, turn["start"], turn["end"])
        if overlap > best_overlap + 1e-9:
            best_overlap = overlap
            best_speaker = turn["speaker"]
    if best_speaker is not None and best_overlap >= max(min_abs, min_ratio * duration):
        return best_speaker
    return _nearest_speaker(start, end, turns)


def _merge_same_speaker(segments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    for seg in segments:
        if merged and seg.get("speaker") == merged[-1].get("speaker"):
            merged[-1]["end"] = max(merged[-1]["end"], seg["end"])
            merged[-1]["text"] = f"{merged[-1]['text']} {seg['text']}".strip()
            if seg.get("words"):
                merged[-1]["words"] = (merged[-1].get("words") or []) + seg["words"]
        else:
            merged.append(dict(seg))
    return merged


def _split_segment_by_words(
    segment: dict[str, Any], turns: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    words = [w for w in (segment.get("words") or []) if w.get("text")]
    if len(words) < 2:
        speaker = speaker_for_interval(segment["start"], segment["end"], turns, min_ratio=0.4)
        return [{**segment, "speaker": speaker}]

    groups: list[dict[str, Any]] = []
    for word in words:
        speaker = speaker_for_interval(
            float(word["start"]), float(word["end"]), turns, min_ratio=0.5, min_abs=0.15
        )
        if groups and groups[-1]["speaker"] == speaker:
            groups[-1]["words"].append(word)
            groups[-1]["end"] = float(word["end"])
        else:
            groups.append(
                {
                    "speaker": speaker,
                    "start": float(word["start"]),
                    "end": float(word["end"]),
                    "words": [word],
                }
            )

    result: list[dict[str, Any]] = []
    for index, group in enumerate(groups):
        text = " ".join(str(w["text"]) for w in group["words"]).strip()
        if not text:
            continue
        start = segment["start"] if index == 0 else group["start"]
        end = segment["end"] if index == len(groups) - 1 else group["end"]
        if end <= start:
            end = start + 0.01
        result.append(
            {"start": start, "end": end, "text": text, "speaker": group["speaker"],
             "words": group["words"]}
        )

    # короткие вставки длиной < 0.5 с между одинаковыми спикерами — сглаживаем
    for i in range(1, len(result) - 1):
        short = result[i]["end"] - result[i]["start"] < 0.5
        if short and result[i - 1]["speaker"] == result[i + 1]["speaker"]:
            result[i]["speaker"] = result[i - 1]["speaker"]

    return _merge_same_speaker(result)


def align(
    segments: list[dict[str, Any]], turns: list[dict[str, Any]]
) -> dict[str, Any]:
    """Раскладывает ASR-сегменты по спикерам, при необходимости дробя по словам."""
    turns = normalize_turns(turns)
    if not turns:
        return {
            "segments": [{**s, "speaker": None} for s in segments],
            "labels": {},
            "meta": {"status": "disabled", "turns": 0, "speakers_found": 0,
                     "unknown_share": 1.0, "mean_turn_sec": 0.0, "quality": "failed"},
        }

    aligned: list[dict[str, Any]] = []
    for segment in segments:
        aligned.extend(_split_segment_by_words(segment, turns))
    aligned = _merge_same_speaker(aligned)

    labels: dict[int, str] = {}
    for segment in aligned:
        speaker = segment.get("speaker")
        if speaker is not None and speaker not in labels:
            labels[speaker] = f"SPEAKER_{len(labels):02d}"

    total = sum(max(0.0, s["end"] - s["start"]) for s in aligned) or 1.0
    unknown = sum(
        max(0.0, s["end"] - s["start"]) for s in aligned if s.get("speaker") is None
    )
    mean_turn = mean(t["end"] - t["start"] for t in turns) if turns else 0.0
    quality = "ok"
    if len(labels) > 15 or mean_turn < 1.5:
        quality = "low"
    if not aligned:
        quality = "failed"
    return {
        "segments": aligned,
        "labels": labels,
        "meta": {
            "status": "ok",
            "turns": len(turns),
            "speakers_found": len(labels),
            "unknown_share": round(unknown / total, 3),
            "mean_turn_sec": round(mean_turn, 2),
            "quality": quality,
        },
    }
