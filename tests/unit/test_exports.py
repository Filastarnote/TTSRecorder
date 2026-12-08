from __future__ import annotations

from types import SimpleNamespace

from app.services.exports import render


def _transcript() -> SimpleNamespace:
    return SimpleNamespace(
        id="t1",
        job_id="j1",
        audio_file_id="a1",
        language="ru",
        model_name="v3_e2e_rnnt",
        device="mps",
        full_text="привет мир",
        word_count=2,
        segment_count=1,
        revision=1,
        diarization_meta_json='{"quality": "ok"}',
    )


SEGMENTS = [
    {
        "idx": 0,
        "start": 1.5,
        "end": 3.25,
        "text": "привет мир",
        "speaker_label": "SPEAKER_00",
        "words": None,
    }
]


def test_srt_format() -> None:
    content, media_type, filename = render(_transcript(), SEGMENTS, "srt")
    assert filename == "transcript.srt"
    assert media_type.startswith("application/x-subrip")
    assert "00:00:01,500 --> 00:00:03,250" in content
    assert "SPEAKER_00: привет мир" in content


def test_vtt_format_without_speakers() -> None:
    content, _, _ = render(_transcript(), SEGMENTS, "vtt", include_speakers=False)
    assert content.startswith("WEBVTT")
    assert "00:00:01.500 --> 00:00:03.250" in content
    assert "SPEAKER_00" not in content
    assert "привет мир" in content


def test_txt_plain() -> None:
    content, _, _ = render(_transcript(), SEGMENTS, "txt", include_speakers=False)
    assert content.strip() == "привет мир"


def test_markdown_has_speaker_section() -> None:
    content, _, filename = render(_transcript(), SEGMENTS, "md")
    assert filename == "transcript.md"
    assert "**SPEAKER_00**" in content
    assert "`00:00:01`" in content


def test_json_roundtrip_fields() -> None:
    import json

    content, _, _ = render(_transcript(), SEGMENTS, "json")
    payload = json.loads(content)
    assert payload["id"] == "t1"
    assert payload["segments"][0]["speaker"] == "SPEAKER_00"


def test_unknown_format_rejected() -> None:
    try:
        render(_transcript(), SEGMENTS, "docx")
    except ValueError as exc:
        assert "Неизвестный формат" in str(exc)
    else:
        raise AssertionError("ожидалось ValueError")
