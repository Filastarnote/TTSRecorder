#!/usr/bin/env bash
# Установка/удаление LaunchAgent, который держит ASR в соответствии с backend-контейнером.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.gigam.asr-watch"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
UID_NUM="$(id -u)"
DOMAIN="gui/${UID_NUM}"

log() { printf '[asr-agent] %s\n' "$*"; }

install_agent() {
    mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/data/logs"
    cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>${ROOT}/infrastructure/scripts/asr_watch.sh</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>10</integer>
    <key>WorkingDirectory</key>
    <string>${ROOT}</string>
    <key>StandardOutPath</key>
    <string>${ROOT}/data/logs/asr-watch.out.log</string>
    <key>StandardErrorPath</key>
    <string>${ROOT}/data/logs/asr-watch.err.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>${HOME}/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    </dict>
    <key>ProcessType</key>
    <string>Background</string>
</dict>
</plist>
PLIST
    chmod 644 "$PLIST"

    launchctl bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    launchctl enable "${DOMAIN}/${LABEL}" 2>/dev/null || true
    launchctl kickstart -k "${DOMAIN}/${LABEL}" 2>/dev/null || true
    log "установлен: $PLIST"
    log "статус: launchctl print ${DOMAIN}/${LABEL}"
}

uninstall_agent() {
    launchctl bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
    rm -f "$PLIST"
    log "удалён: $PLIST"
}

status_agent() {
    if [[ ! -f "$PLIST" ]]; then
        log "не установлен"
        return 1
    fi
    if launchctl print "${DOMAIN}/${LABEL}" >/dev/null 2>&1; then
        log "запущен (${DOMAIN}/${LABEL})"
        return 0
    fi
    log "plist есть, но агент не загружен"
    return 1
}

case "${1:-status}" in
    install)   install_agent ;;
    uninstall) uninstall_agent ;;
    status)    status_agent ;;
    *)
        echo "usage: $0 {install|uninstall|status}" >&2
        exit 2
        ;;
esac
