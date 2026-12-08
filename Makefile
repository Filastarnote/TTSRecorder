SHELL := /bin/bash
ROOT := $(shell pwd)

.DEFAULT_GOAL := help
.PHONY: help bootstrap models poc asr backend mcp up down restart logs ps test test-unit test-integration mcp-smoke clean

help:
	@echo "GigaAM-v3 Local Speech Intelligence"
	@echo ""
	@echo "  make bootstrap   установить uv/Python/зависимости, создать .env и каталоги"
	@echo "  make models      скачать веса GigaAM-v3 и sherpa-onnx"
	@echo "  make poc         повторить PoC-замеры (CPU/MPS/WER/диаризация)"
	@echo "  make asr         нативный ASR на 127.0.0.1:8100 (MPS)"
	@echo "  make backend     backend локально на 127.0.0.1:8000"
	@echo "  make mcp         MCP-сервер локально на 127.0.0.1:8200"
	@echo "  make up          backend + frontend + MCP в Docker"
	@echo "  make down        остановить контейнеры"
	@echo "  make logs        логи контейнеров"
	@echo "  make test        unit-тесты backend"
	@echo "  make mcp-smoke   smoke-тест MCP через официальный SDK"

bootstrap:
	bash infrastructure/scripts/bootstrap.sh

models:
	bash infrastructure/scripts/fetch_models.sh

poc:
	asr-service/.venv/bin/python infrastructure/scripts/poc_asr.py

asr:
	bash infrastructure/scripts/run_asr.sh

backend:
	bash infrastructure/scripts/run_backend.sh

mcp:
	bash infrastructure/scripts/run_mcp.sh

up:
	docker compose up -d --build

down:
	docker compose down

restart:
	docker compose restart backend mcp-server frontend

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

test: test-unit test-integration

test-unit:
	PYTHONPATH=backend backend/.venv/bin/python -m pytest tests/unit -q

test-integration:
	PYTHONPATH=backend backend/.venv/bin/python -m pytest tests/integration -q

mcp-smoke:
	set -a && source .env && set +a && mcp-server/.venv/bin/python tests/mcp_smoke.py

clean:
	rm -rf data/exports/* data/logs/*
	docker compose down --remove-orphans
