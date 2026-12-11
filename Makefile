SHELL := /bin/bash
ROOT := $(shell pwd)

.DEFAULT_GOAL := help
.PHONY: help bootstrap models poc asr asr-start asr-stop asr-status asr-agent-install asr-agent-uninstall asr-agent-status backend mcp up down restart logs ps test test-unit test-integration mcp-smoke clean

help:
	@echo "GigaAM-v3 Local Speech Intelligence"
	@echo ""
	@echo "  make bootstrap   установить uv/Python/зависимости, создать .env и каталоги"
	@echo "  make models      скачать веса GigaAM-v3 и sherpa-onnx"
	@echo "  make poc         повторить PoC-замеры (CPU/MPS/WER/диаризация)"
	@echo "  make asr         нативный ASR на 127.0.0.1:8100 в переднем плане (MPS)"
	@echo "  make asr-start   нативный ASR в фоне"
	@echo "  make asr-stop    остановить фоновый ASR"
	@echo "  make asr-status  состояние ASR"
	@echo "  make asr-agent-install    автозапуск ASR вместе с backend-контейнером (LaunchAgent)"
	@echo "  make asr-agent-uninstall  удалить автозапуск"
	@echo "  make backend     backend локально на 127.0.0.1:8000"
	@echo "  make mcp         MCP-сервер локально на 127.0.0.1:8200"
	@echo "  make up          ASR + backend + frontend + MCP в Docker"
	@echo "  make down        остановить контейнеры и ASR"
	@echo "  make logs        логи контейнеров"
	@echo "  make test        unit + integration"
	@echo "  make mcp-smoke   smoke-тест MCP через официальный SDK"

bootstrap:
	bash infrastructure/scripts/bootstrap.sh

models:
	bash infrastructure/scripts/fetch_models.sh

poc:
	asr-service/.venv/bin/python infrastructure/scripts/poc_asr.py

asr:
	bash infrastructure/scripts/run_asr.sh

asr-start:
	bash infrastructure/scripts/asr_control.sh start

asr-stop:
	bash infrastructure/scripts/asr_control.sh stop

asr-status:
	bash infrastructure/scripts/asr_control.sh status

asr-agent-install:
	bash infrastructure/scripts/asr_agent.sh install

asr-agent-uninstall:
	bash infrastructure/scripts/asr_agent.sh uninstall

asr-agent-status:
	bash infrastructure/scripts/asr_agent.sh status

backend:
	bash infrastructure/scripts/run_backend.sh

mcp:
	bash infrastructure/scripts/run_mcp.sh

up:
	bash infrastructure/scripts/asr_control.sh start
	docker compose up -d --build

down:
	docker compose down
	bash infrastructure/scripts/asr_control.sh stop

restart:
	bash infrastructure/scripts/asr_control.sh start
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
	bash infrastructure/scripts/asr_control.sh stop
	rm -rf data/exports/* data/logs/*
	docker compose down --remove-orphans
