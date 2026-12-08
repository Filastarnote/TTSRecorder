#!/usr/bin/env bash
# Скачивание весов GigaAM-v3 и моделей диаризации sherpa-onnx с проверкой SHA256.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

GIGAM_DIR="$ROOT/models/gigaam"
SHERPA_DIR="$ROOT/models/sherpa"
SEG_NAME="sherpa-onnx-pyannote-segmentation-3-0"
SEG_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/${SEG_NAME}.tar.bz2"
SEG_SHA="220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079"
EMB_NAME="3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"
EMB_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/${EMB_NAME}"
EMB_SHA="f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498"

log() { printf '\033[1;34m[models]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[models] %s\033[0m\n' "$*" >&2; exit 1; }

[[ -x "$ROOT/asr-service/.venv/bin/python" ]] || die "Сначала выполните make bootstrap"

mkdir -p "$GIGAM_DIR" "$SHERPA_DIR"

log "GigaAM v3_e2e_rnnt + VAD"
ASR_DOWNLOAD_ROOT="$GIGAM_DIR" "$ROOT/asr-service/.venv/bin/python" - <<'PY'
import os
from pathlib import Path
from gigaam import load_model

root = Path(os.environ["ASR_DOWNLOAD_ROOT"])
for name in ("v3_e2e_rnnt", "vad"):
    if (root / f"{name}.ckpt").exists():
        print(f"{name}: уже на месте")
        continue
    print(f"{name}: скачивание…")
    load_model(name, device="cpu", download_root=str(root))
    print(f"{name}: готово")
PY

if [[ -f "$SHERPA_DIR/$SEG_NAME/model.onnx" ]] \
   && [[ "$(shasum -a 256 "$SHERPA_DIR/$SEG_NAME/model.onnx" | cut -d' ' -f1)" == "$SEG_SHA" ]]; then
    log "Сегментация pyannote: уже на месте"
else
    log "Сегментация pyannote: скачивание"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    curl -fL --retry 3 -o "$tmp/seg.tar.bz2" "$SEG_URL"
    rm -rf "$SHERPA_DIR/$SEG_NAME"
    tar -xjf "$tmp/seg.tar.bz2" -C "$SHERPA_DIR"
    got="$(shasum -a 256 "$SHERPA_DIR/$SEG_NAME/model.onnx" | cut -d' ' -f1)"
    [[ "$got" == "$SEG_SHA" ]] || die "SHA256 model.onnx не совпал: $got"
fi

if [[ -f "$SHERPA_DIR/$EMB_NAME" ]] \
   && [[ "$(shasum -a 256 "$SHERPA_DIR/$EMB_NAME" | cut -d' ' -f1)" == "$EMB_SHA" ]]; then
    log "Эмбеддинги 3dspeaker: уже на месте"
else
    log "Эмбеддинги 3dspeaker: скачивание"
    curl -fL --retry 3 -o "$SHERPA_DIR/$EMB_NAME.part" "$EMB_URL"
    got="$(shasum -a 256 "$SHERPA_DIR/$EMB_NAME.part" | cut -d' ' -f1)"
    [[ "$got" == "$EMB_SHA" ]] || die "SHA256 модели не совпал: $got"
    mv "$SHERPA_DIR/$EMB_NAME.part" "$SHERPA_DIR/$EMB_NAME"
fi

log "Готово. Модели в $GIGAM_DIR и $SHERPA_DIR"
