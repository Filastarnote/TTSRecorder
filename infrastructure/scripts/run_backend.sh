#!/usr/bin/env bash
# Backend локально (без Docker), для разработки с нативным ASR и Ollama на хосте.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

set -a
# shellcheck disable=SC1091
source .env
set +a

export DATA_DIR="$ROOT/data"
export DB_URL="sqlite:///$ROOT/data/app.db"
export ASR_URL="${ASR_URL//host.docker.internal/127.0.0.1}"
export ASR_URL="${ASR_URL:-http://127.0.0.1:8100}"
export OLLAMA_URL="${OLLAMA_URL//host.docker.internal/127.0.0.1}"
export OLLAMA_URL="${OLLAMA_URL:-http://127.0.0.1:11434}"
# .env содержит адреса для Docker; при нативном запуске LM Studio/Ollama на хосте.
export OPENAI_BASE_URL="${OPENAI_BASE_URL//host.docker.internal/127.0.0.1}"
export OPENAI_BASE_URL="${OPENAI_BASE_URL:-http://127.0.0.1:1234/v1}"
export SHERPA_SEG_MODEL="$ROOT/models/sherpa/sherpa-onnx-pyannote-segmentation-3-0/model.onnx"
export SHERPA_EMB_MODEL="$ROOT/models/sherpa/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"
export PATH="$ROOT/models/bin:$PATH"

exec "$ROOT/backend/.venv/bin/uvicorn" app.main:app \
    --app-dir "$ROOT/backend" \
    --host 127.0.0.1 --port 8000 --log-level info
