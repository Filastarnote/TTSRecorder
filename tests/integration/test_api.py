from __future__ import annotations

import io
import math
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

HEADERS = {"Authorization": "Bearer test-api-token"}


@pytest.fixture(scope="module")
def client():
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


def make_wav(seconds: float = 1.0, freq: float = 440.0, rate: int = 16000) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        frames = bytearray()
        for i in range(int(seconds * rate)):
            value = int(12000 * math.sin(2 * math.pi * freq * i / rate))
            frames += struct.pack("<h", value)
        wav.writeframes(bytes(frames))
    return buffer.getvalue()


def test_health_without_token(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json()["db"] == "ok"


def test_files_require_token(client: TestClient) -> None:
    response = client.get("/api/v1/files")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHORIZED"


def test_upload_range_and_delete(client: TestClient) -> None:
    wav = make_wav()
    response = client.post(
        "/api/v1/files",
        headers=HEADERS,
        files={"files": ("пример.wav", wav, "audio/wav")},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert len(body["items"]) == 1
    audio = body["items"][0]
    audio_id = audio["id"]
    assert audio["duration_sec"] == pytest.approx(1.0, abs=0.05)

    listed = client.get("/api/v1/files", headers=HEADERS, params={"limit": 10})
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    content = client.get(
        f"/api/v1/files/{audio_id}/content",
        headers={**HEADERS, "Range": "bytes=0-99"},
    )
    assert content.status_code == 206
    assert content.headers["content-range"].startswith("bytes 0-99/")
    assert content.headers["etag"]
    assert len(content.content) == 100

    bad = client.get(
        f"/api/v1/files/{audio_id}/content",
        headers={**HEADERS, "Range": "bytes=999999-"},
    )
    assert bad.status_code == 416

    deleted = client.delete(
        f"/api/v1/files/{audio_id}", headers=HEADERS, params={"cascade": "true"}
    )
    assert deleted.status_code == 200
    assert client.get(f"/api/v1/files/{audio_id}", headers=HEADERS).status_code == 404


def test_duplicate_upload(client: TestClient) -> None:
    wav = make_wav(freq=880.0)
    first = client.post(
        "/api/v1/files", headers=HEADERS, files={"files": ("a.wav", wav, "audio/wav")}
    )
    assert first.status_code == 201
    audio_id = first.json()["items"][0]["id"]
    second = client.post(
        "/api/v1/files", headers=HEADERS, files={"files": ("b.wav", wav, "audio/wav")}
    )
    assert second.status_code == 201
    assert second.json()["items"] == []
    assert second.json()["duplicates"][0]["existing_id"] == audio_id
    client.delete(f"/api/v1/files/{audio_id}", headers=HEADERS, params={"cascade": "true"})


def test_rejects_unsupported_extension(client: TestClient) -> None:
    response = client.post(
        "/api/v1/files", headers=HEADERS, files={"files": ("note.txt", b"hello", "text/plain")}
    )
    assert response.status_code in (400, 415)
    assert response.json()["error"]["code"] in ("UNSUPPORTED_MEDIA", "VALIDATION_ERROR")


def test_jobs_validate_audio_id(client: TestClient) -> None:
    response = client.post(
        "/api/v1/jobs",
        headers=HEADERS,
        json={
            "audio_file_ids": ["missing-id"],
            "options": {"diarization": False},
            "model": "v3_e2e_rnnt",
        },
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"


def test_transcript_not_found(client: TestClient) -> None:
    response = client.get("/api/v1/transcripts/missing", headers=HEADERS)
    assert response.status_code == 404


def make_live_webm(seconds: float = 2.0) -> bytes:
    """WebM, как его пишет MediaRecorder: без длительности в заголовке."""
    from app.audio.ffmpeg import _ffmpeg_exe

    with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as handle:
        path = Path(handle.name)
    try:
        subprocess.run(
            [
                _ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i",
                f"sine=frequency=440:sample_rate=48000:duration={seconds}",
                "-c:a", "libopus", "-f", "webm", "-live", "1", str(path),
            ],
            check=True,
            capture_output=True,
        )
        return path.read_bytes()
    finally:
        path.unlink(missing_ok=True)


def test_upload_streamed_webm_without_duration(client: TestClient) -> None:
    webm = make_live_webm(2.0)
    response = client.post(
        "/api/v1/files",
        headers=HEADERS,
        files={"files": ("dictation.webm", webm, "audio/webm")},
    )
    assert response.status_code == 201, response.text
    audio = response.json()["items"][0]
    assert audio["duration_sec"] == pytest.approx(2.0, abs=0.15)
    assert audio["codec"] == "opus"
    client.delete(
        f"/api/v1/files/{audio['id']}", headers=HEADERS, params={"cascade": "true"}
    )
