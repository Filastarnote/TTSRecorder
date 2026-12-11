from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

HEADERS = {"Authorization": "Bearer test-api-token"}
BYTES_PER_SEC = 32000  # 16 kHz * 2 байта, mono


@pytest.fixture(scope="module")
def monkeypatch_module():
    import pytest as _pytest

    with _pytest.MonkeyPatch.context() as mp:
        yield mp


@pytest.fixture(scope="module")
def asr_calls(monkeypatch_module):
    """Подменяет recognize_segment на фиктивный ASR с детерминированными словами."""
    from app.services.asr_client import AsrClient

    calls: list[str] = []

    async def fake_segment(self, path: str, word_timestamps: bool = True) -> dict:
        calls.append(path)
        return {
            "text": "привет мир",
            "words": [
                {"text": "привет", "start": 0.1, "end": 0.9},
                {"text": "мир", "start": 1.0, "end": 1.5},
            ],
            "duration_sec": 5.0,
            "processing_sec": 0.05,
            "device": "mps",
        }

    monkeypatch_module.setattr(AsrClient, "recognize_segment", fake_segment)
    return calls


@pytest.fixture(scope="module")
def client(asr_calls):
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


def create_session(client: TestClient) -> str:
    response = client.post(
        "/api/v1/live/sessions",
        headers=HEADERS,
        json={"title": "Интеграционная сессия", "num_speakers": 2, "diarization": True},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_ws_requires_token(client: TestClient) -> None:
    session_id = create_session(client)
    with pytest.raises(Exception):
        with client.websocket_connect(
            f"/api/v1/live/sessions/{session_id}/stream"
        ) as ws:
            ws.receive()


def test_stream_windows_and_finalize(client: TestClient, asr_calls: list[str]) -> None:
    session_id = create_session(client)
    silence = b"\x00" * BYTES_PER_SEC  # 1 секунда тишины (32000 байт)

    with client.websocket_connect(
        f"/api/v1/live/sessions/{session_id}/stream?token=test-api-token"
    ) as ws:
        ready = ws.receive_json()
        assert ready["type"] == "ready"

        # одно полное окно 5 с → окно уходит в ASR, приходит сегмент
        ws.send_bytes(silence * 5)
        segment = ws.receive_json()
        assert segment["type"] == "segment"
        assert segment["text"] == "привет мир"
        assert segment["start_sec"] == pytest.approx(0.1)
        assert segment["end_sec"] == pytest.approx(1.5)
        assert asr_calls[-1].endswith(".wav") and "live/" in asr_calls[-1]

        # хвост 1 с + pause → резка по паузе, дедуп по таймкодам пропускает не всё
        ws.send_bytes(silence)
        ws.send_json({"type": "pause"})
        segment2 = ws.receive_json()
        assert segment2["type"] == "segment"
        assert segment2["idx"] == 2
        assert segment2["start_sec"] >= 4.0

        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"

    detail = client.get(f"/api/v1/live/sessions/{session_id}", headers=HEADERS)
    assert detail.status_code == 200
    body = detail.json()
    assert body["session"]["status"] == "recording"
    assert len(body["segments"]) == 2

    # финализация: WAV собирается, создаются AudioFile + Job
    result = client.post(
        f"/api/v1/live/sessions/{session_id}/finalize", headers=HEADERS
    )
    assert result.status_code == 202, result.text
    payload = result.json()
    assert payload["status"] == "finalized"
    assert payload["job_id"]
    assert payload["duration_sec"] == pytest.approx(6.0, abs=0.5)

    after = client.get(f"/api/v1/live/sessions/{session_id}", headers=HEADERS).json()
    assert after["session"]["status"] == "finalized"
    assert after["session"]["job_id"] == payload["job_id"]

    files = client.get("/api/v1/files", headers=HEADERS, params={"limit": 10})
    assert files.json()["total"] == 1
    audio = files.json()["items"][0]
    assert audio["extension"] == "wav"
    assert audio["sample_rate"] == 16000
    assert audio["channels"] == 1

    # повторная финализация невозможна
    again = client.post(f"/api/v1/live/sessions/{session_id}/finalize", headers=HEADERS)
    assert again.status_code == 409


def test_finalize_without_audio(client: TestClient) -> None:
    session_id = create_session(client)
    result = client.post(f"/api/v1/live/sessions/{session_id}/finalize", headers=HEADERS)
    assert result.status_code in (409, 404), result.text