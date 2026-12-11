from __future__ import annotations

import os
import sys
import tempfile
import wave
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
TMP = Path(tempfile.mkdtemp(prefix="gigam-asr-tests-"))

os.environ["DATA_DIR"] = str(TMP / "data")
os.environ["ASR_TOKEN"] = "test-asr-token"
os.environ["ASR_SEGMENT_TIMEOUT_SEC"] = "5"

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


@pytest.fixture()
def wav_path(tmp_data: Path) -> str:
    """Создаёт WAV-файл в DATA_DIR и возвращает относительный путь."""
    target = tmp_data / "live" / "window.wav"
    target.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(target), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(16000)
        handle.writeframes(b"\x00\x00" * 16000)  # 1 с тишины
    return "live/window.wav"


@pytest.fixture()
def tmp_data() -> Path:
    from app.config import Settings

    settings = Settings()
    return settings.data_path