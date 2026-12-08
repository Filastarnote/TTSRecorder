#!/usr/bin/env bash
# Первичная установка: uv, Python 3.12, зависимости, .env, каталоги, GigaAM.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

log() { printf '\033[1;34m[bootstrap]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[bootstrap] %s\033[0m\n' "$*" >&2; exit 1; }

if ! command -v uv >/dev/null 2>&1; then
    log "uv не найден — устанавливаю"
    curl -LsSf https://astral.sh/uv/install.sh | sh
    # shellcheck disable=SC1091
    source "$HOME/.local/bin/env" 2>/dev/null || export PATH="$HOME/.local/bin:$PATH"
fi
command -v uv >/dev/null 2>&1 || die "uv не установился"

log "Python 3.12 через uv"
uv python install 3.12

if [[ ! -f .env ]]; then
    log "Создаю .env со случайными токенами"
    cp .env.example .env
    api="$(openssl rand -base64 48 | tr -d '\n')"
    mcp="$(openssl rand -base64 48 | tr -d '\n')"
    asr="$(openssl rand -base64 48 | tr -d '\n')"
    sed -i '' "s|^API_TOKEN=.*|API_TOKEN=${api}|" .env
    sed -i '' "s|^MCP_TOKEN=.*|MCP_TOKEN=${mcp}|" .env
    sed -i '' "s|^ASR_TOKEN=.*|ASR_TOKEN=${asr}|" .env
    chmod 600 .env
else
    log ".env уже существует — не трогаю"
fi

if [[ -d vendor/GigaAM/.git ]]; then
    log "GigaAM уже склонирован"
else
    log "Клонирую GigaAM (зафиксированный коммит)"
    git clone https://github.com/salute-developers/GigaAM vendor/GigaAM
    git -C vendor/GigaAM checkout 323ca6982c2238f9a7dd728e769dce09e1bcb908
fi

log "Каталоги данных"
mkdir -p data/uploads data/normalized data/exports data/inbox data/logs \
         models/gigaam models/sherpa tests/reports

for project in asr-service backend mcp-server; do
    log "Зависимости: $project"
    uv sync --project "$project"
done

cat <<'EOF'

Готово. Дальше:
  make models     # скачать веса GigaAM и sherpa-onnx
  make asr        # нативный ASR на 127.0.0.1:8100 (MPS)
  make up         # backend + frontend + MCP в Docker
  open http://127.0.0.1:8080
EOF
