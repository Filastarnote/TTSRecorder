#!/usr/bin/env bash
# Связывает жизненный цикл нативного ASR с backend-контейнером.
# Пока контейнер запущен — ASR работает; после его остановки (с задержкой)
# ASR гасится. Рассчитан на запуск из LaunchAgent, но работает и вручную.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG="$ROOT/data/logs/asr-watch.log"
GRACE_SEC="${ASR_WATCH_GRACE_SEC:-45}"
POLL_SEC="${ASR_WATCH_POLL_SEC:-5}"
PROJECT="${COMPOSE_PROJECT_NAME:-gigam-audio}"
SERVICE="backend"

mkdir -p "$(dirname "$LOG")"

log() { printf '%s [asr-watch] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >>"$LOG"; }

find_docker() {
    local candidate
    if candidate="$(command -v docker 2>/dev/null)" && [[ -x "$candidate" ]]; then
        echo "$candidate"
        return 0
    fi
    for candidate in \
        "$HOME/.local/bin/docker" \
        /usr/local/bin/docker \
        /opt/homebrew/bin/docker \
        /Applications/Docker.app/Contents/Resources/bin/docker; do
        [[ -x "$candidate" ]] && { echo "$candidate"; return 0; }
    done
    return 1
}

DOCKER_BIN="$(find_docker || true)"

backend_running() {
    [[ -n "$DOCKER_BIN" ]] || return 1
    "$DOCKER_BIN" ps \
        --filter "label=com.docker.compose.project=${PROJECT}" \
        --filter "label=com.docker.compose.service=${SERVICE}" \
        --format '{{.Names}}' 2>/dev/null | grep -q .
}

log "старт наблюдателя: project=$PROJECT docker=${DOCKER_BIN:-не найден}"

seen_running=0
last_running=0

while true; do
    if backend_running; then
        if ((seen_running == 0)); then
            log "backend запущен — поднимаю ASR"
        fi
        seen_running=1
        last_running=$(date +%s)
        bash "$ROOT/infrastructure/scripts/asr_control.sh" start --no-wait >/dev/null 2>&1 || true
    elif ((seen_running == 1)); then
        now=$(date +%s)
        if ((now - last_running >= GRACE_SEC)); then
            log "backend остановлен — гашу ASR"
            bash "$ROOT/infrastructure/scripts/asr_control.sh" stop >/dev/null 2>&1 || true
            seen_running=0
        fi
    fi
    sleep "$POLL_SEC"
done
