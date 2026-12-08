from __future__ import annotations

from app.services.alignment import align, normalize_turns, speaker_for_interval


def test_normalize_sorts_and_merges_same_speaker() -> None:
    turns = [
        {"start": 2.0, "end": 3.0, "speaker": 1},
        {"start": 0.0, "end": 1.0, "speaker": 0},
        {"start": 1.02, "end": 1.8, "speaker": 0},
        {"start": 5.0, "end": 5.0, "speaker": 0},
    ]
    result = normalize_turns(turns)
    assert len(result) == 2
    assert result[0] == {"start": 0.0, "end": 1.8, "speaker": 0}
    assert result[1]["speaker"] == 1


def test_speaker_by_majority_overlap() -> None:
    turns = [
        {"start": 0.0, "end": 2.0, "speaker": 7},
        {"start": 2.0, "end": 4.0, "speaker": 8},
    ]
    assert speaker_for_interval(1.2, 2.4, turns) == 7
    assert speaker_for_interval(2.2, 3.9, turns) == 8


def test_speaker_nearest_fallback() -> None:
    turns = [{"start": 0.0, "end": 1.0, "speaker": 3}]
    assert speaker_for_interval(0.9, 1.1, turns) == 3
    assert speaker_for_interval(9.0, 10.0, turns) is None


def test_align_without_turns_marks_unknown() -> None:
    segments = [{"idx": 0, "start": 0.0, "end": 1.0, "text": "привет"}]
    result = align(segments, [])
    assert result["segments"][0]["speaker"] is None
    assert result["meta"]["status"] == "disabled"
    assert result["meta"]["unknown_share"] == 1.0


def test_align_splits_segment_by_words() -> None:
    segments = [
        {
            "idx": 0,
            "start": 0.0,
            "end": 4.0,
            "text": "привет как дела хорошо",
            "words": [
                {"text": "привет", "start": 0.0, "end": 1.0},
                {"text": "как", "start": 1.0, "end": 2.0},
                {"text": "дела", "start": 2.0, "end": 3.0},
                {"text": "хорошо", "start": 3.0, "end": 4.0},
            ],
        }
    ]
    turns = [
        {"start": 0.0, "end": 2.0, "speaker": 0},
        {"start": 2.0, "end": 4.0, "speaker": 1},
    ]
    result = align(segments, turns)
    assert result["labels"] == {0: "SPEAKER_00", 1: "SPEAKER_01"}
    assert len(result["segments"]) == 2
    assert result["segments"][0]["speaker"] == 0
    assert result["segments"][1]["speaker"] == 1
    assert "привет" in result["segments"][0]["text"]
    assert "хорошо" in result["segments"][1]["text"]
