#!/usr/bin/env bash
# Нативный ASR на macOS (MPS). Слушает только loopback.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

set -a
# shellcheck disable=SC1091
source .env
set +a

export DATA_DIR="$ROOT/data"
export ASR_DOWNLOAD_ROOT="$ROOT/models/gigaam"
export ASR_DEVICE="${ASR_DEVICE:-mps}"
export ASR_BIND="${ASR_BIND:-127.0.0.1}"
export ASR_PORT="${ASR_PORT:-8100}"
export PATH="$ROOT/models/bin:$PATH"

exec "$ROOT/asr-service/.venv/bin/uvicorn" app.main:app \
    --app-dir "$ROOT/asr-service" \
    --host "$ASR_BIND" --port "$ASR_PORT" --log-level info
