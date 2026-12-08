from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TMP = Path(tempfile.mkdtemp(prefix="gigam-tests-"))

os.environ["API_TOKEN"] = "test-api-token"
os.environ["MCP_TOKEN"] = "test-mcp-token"
os.environ["ASR_TOKEN"] = "test-asr-token"
os.environ["DATA_DIR"] = str(TMP / "data")
os.environ["DB_URL"] = f"sqlite:///{TMP / 'test.db'}"
os.environ["LLM_PROVIDER"] = "none"
os.environ["DIARIZATION_ENABLED"] = "false"
os.environ["ASR_URL"] = "http://127.0.0.1:9"

for path in (ROOT / "backend",):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

os.environ["PATH"] = f"{ROOT / 'models' / 'bin'}:{os.environ.get('PATH', '')}"
