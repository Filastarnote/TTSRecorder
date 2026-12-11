#!/usr/bin/env bash
# Управление нативным ASR как фоновым процессом: start / stop / restart / status / wait.
# MPS доступен только вне Docker, поэтому модель живёт на хосте, а backend ходит к ней
# через host.docker.internal:8100.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ -f "$ROOT/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "$ROOT/.env"
    set +a
fi

PORT="${ASR_PORT:-8100}"
HOST="${ASR_BIND:-127.0.0.1}"
URL="http://${HOST}:${PORT}/v1/health"
START_TIMEOUT="${ASR_START_TIMEOUT:-240}"
STOP_TIMEOUT="${ASR_STOP_TIMEOUT:-20}"

LOG_DIR="$ROOT/data/logs"
PID_FILE="$LOG_DIR/asr.pid"
LOG_FILE="$LOG_DIR/asr.log"
LOCK_DIR="$LOG_DIR/asr.lock"

mkdir -p "$LOG_DIR"

log() { printf '[asr-control] %s\n' "$*"; }

health_ok() {
    curl -fsS -m 2 "$URL" >/dev/null 2>&1
}

read_pid() {
    [[ -f "$PID_FILE" ]] && tr -d '[:space:]' <"$PID_FILE" || true
}

is_our_pid() {
    local pid="${1:-}"
    [[ -n "$pid" ]] || return 1
    ps -p "$pid" -o command= 2>/dev/null | grep -q 'uvicorn app.main:app'
}

port_busy() {
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1
}

acquire_lock() {
    local deadline=$((SECONDS + 10))
    while ! mkdir "$LOCK_DIR" 2>/dev/null; do
        if ((SECONDS >= deadline)); then
            # Замок мог остаться от убитого процесса: если он старше минуты — снимаем.
            if [[ -d "$LOCK_DIR" ]] && find "$LOCK_DIR" -maxdepth 0 -mmin +1 | grep -q .; then
                rmdir "$LOCK_DIR" 2>/dev/null || true
                continue
            fi
            log "не удалось взять блокировку $LOCK_DIR"
            return 1
        fi
        sleep 0.2
    done
}

release_lock() {
    rmdir "$LOCK_DIR" 2>/dev/null || true
}

wait_healthy() {
    local deadline=$((SECONDS + START_TIMEOUT))
    local pid
    while ((SECONDS < deadline)); do
        if health_ok; then
            log "ASR готов: $URL"
            return 0
        fi
        pid="$(read_pid)"
        if [[ -n "$pid" ]] && ! is_our_pid "$pid"; then
            log "процесс ASR завершился при запуске"
            rm -f "$PID_FILE"
            [[ -f "$LOG_FILE" ]] && tail -n 30 "$LOG_FILE" >&2
            return 1
        fi
        sleep 1
    done
    log "ASR не ответил за ${START_TIMEOUT}s"
    [[ -f "$LOG_FILE" ]] && tail -n 30 "$LOG_FILE" >&2
    return 1
}

cmd_start() {
    local no_wait=0
    [[ "${1:-}" == "--no-wait" ]] && no_wait=1

    if health_ok; then
        log "ASR уже запущен: $URL"
        return 0
    fi

    acquire_lock
    trap release_lock EXIT

    if health_ok; then
        log "ASR уже запущен: $URL"
        return 0
    fi

    local pid
    pid="$(read_pid)"
    if is_our_pid "$pid"; then
        log "ASR загружается (pid $pid)"
    else
        rm -f "$PID_FILE"
        if port_busy; then
            log "порт $PORT занят другим процессом"
            return 1
        fi
        log "запускаю нативный ASR (device=${ASR_DEVICE:-mps})"
        (
            nohup bash "$ROOT/infrastructure/scripts/run_asr.sh" >>"$LOG_FILE" 2>&1 &
            echo $! >"$PID_FILE"
        )
        pid="$(read_pid)"
        log "pid $pid, лог $LOG_FILE"
    fi

    if ((no_wait)); then
        return 0
    fi
    wait_healthy
}

cmd_stop() {
    local pid
    pid="$(read_pid)"
    if ! is_our_pid "$pid"; then
        rm -f "$PID_FILE"
        log "ASR не запущен"
        return 0
    fi

    log "останавливаю ASR (pid $pid)"
    kill -TERM "$pid" 2>/dev/null || true
    local deadline=$((SECONDS + STOP_TIMEOUT))
    while is_our_pid "$pid" && ((SECONDS < deadline)); do
        sleep 0.5
    done
    if is_our_pid "$pid"; then
        log "не завершился за ${STOP_TIMEOUT}s — kill -9"
        kill -KILL "$pid" 2>/dev/null || true
    fi
    rm -f "$PID_FILE"
    log "ASR остановлен"
}

cmd_status() {
    local pid
    pid="$(read_pid)"
    if health_ok; then
        log "работает: $URL (pid ${pid:-неизвестен})"
        return 0
    fi
    if is_our_pid "$pid"; then
        log "загружается: pid $pid"
        return 1
    fi
    log "не запущен: $URL"
    return 1
}

case "${1:-status}" in
    start)   cmd_start "${2:-}" ;;
    stop)    cmd_stop ;;
    restart) cmd_stop; cmd_start "${2:-}" ;;
    wait)    wait_healthy ;;
    status)  cmd_status ;;
    *)
        echo "usage: $0 {start [--no-wait]|stop|restart|wait|status}" >&2
        exit 2
        ;;
esac
