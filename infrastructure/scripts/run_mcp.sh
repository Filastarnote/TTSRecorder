#!/usr/bin/env bash
# MCP-сервер локально (Streamable HTTP или stdio).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

set -a
# shellcheck disable=SC1091
source .env
set +a

# .env содержит адреса и пути для Docker; нативный запуск — только loopback
# и каталоги этого репозитория.
export BACKEND_URL="${MCP_BACKEND_URL:-http://127.0.0.1:8000}"
export INBOX_DIR="$ROOT/data/inbox"
export MCP_HOST="${MCP_LOCAL_HOST:-127.0.0.1}"
export MCP_PORT="${MCP_PORT:-8200}"
export MCP_TRANSPORT="${MCP_TRANSPORT:-streamable-http}"

cd "$ROOT/mcp-server"
exec "$ROOT/mcp-server/.venv/bin/python" -m app.main
