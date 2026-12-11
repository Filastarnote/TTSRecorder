from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


class FakeEngine:
    """Лёгкая замена AsrEngine: модель не загружается."""

    def __init__(self, settings) -> None:  # noqa: ANN001
        self.settings = settings
        self.device = "cpu"

    def transcribe_segment(self, path: str, word_timestamps: bool = True) -> dict:
        assert path == "live/window.wav"
        return {
            "text": "привет мир",
            "words": [
                {"text": "привет", "start": 0.1, "end": 0.5},
                {"text": "мир", "start": 0.6, "end": 0.9},
            ],
            "duration_sec": 1.0,
            "processing_sec": 0.01,
            "device": "cpu",
        }


@pytest.fixture(scope="module")
def client(monkeypatch_module):
    import app.main as main_module

    monkeypatch_module.setattr(main_module, "AsrEngine", FakeEngine)
    with TestClient(main_module.app) as test_client:
        yield test_client


@pytest.fixture(scope="module")
def monkeypatch_module():
    from _pytest.monkeypatch import MonkeyPatch

    with MonkeyPatch.context() as patch:
        yield patch


AUTH = {"Authorization": "Bearer test-asr-token"}


def test_segment_requires_token(client):
    response = client.post("/v1/recognize/segment", json={"path": "live/window.wav"})
    assert response.status_code == 401


def test_segment_recognizes_window(client, wav_path):
    response = client.post(
        "/v1/recognize/segment",
        json={"path": wav_path},
        headers=AUTH,
    )
    assert response.status_code == 200
    body = response.json()
    assert body["text"] == "привет мир"
    assert body["words"][0]["text"] == "привет"
    assert body["duration_sec"] == 1.0


def test_segment_missing_file(client):
    response = client.post(
        "/v1/recognize/segment", json={"path": "live/nope.wav"}, headers=AUTH
    )
    assert response.status_code == 404


def test_segment_rejects_absolute_path(client):
    response = client.post(
        "/v1/recognize/segment", json={"path": "/etc/passwd.wav"}, headers=AUTH
    )
    assert response.status_code == 400


def test_segment_rejects_non_wav(client, tmp_data):
    target = tmp_data / "live" / "window.mp3"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"fake")
    response = client.post(
        "/v1/recognize/segment", json={"path": "live/window.mp3"}, headers=AUTH
    )
    assert response.status_code == 400