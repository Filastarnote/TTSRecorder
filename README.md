# GigaAM-v3 Local Speech Intelligence + MCP

Полностью локальная система распознавания и анализа русской речи на базе **GigaAM-v3 `v3_e2e_rnnt`**: диктовка, загрузка аудио, транскрипты с таймкодами, диаризация спикеров, LLM-аналитика и MCP-сервер для AI-агентов (Claude Code, Hermes и другие клиенты с поддержкой MCP).

Облачные API не обязательны. ASR работает нативно на Apple Silicon через MPS, LLM — локальный Ollama, данные лежат в `./data`.

```
Браузер ──► nginx (:8085) ──► backend FastAPI (:8000) ──► ASR-сервис (:8100, нативно, MPS)
                                   │                        └─ GigaAM v3_e2e_rnnt + VAD
                                   ├─► sherpa-onnx (диаризация, CPU, in-process)
                                   ├─► LM Studio (:1234) / Ollama
                                   └─► SQLite + ./data

MCP-агенты ──HTTP/stdio──► mcp-server (:8200) ──Bearer──► backend
```

Почему ASR нативно, а остальное в Docker: на macOS контейнер не получает доступ к MPS и считает только на CPU. Нативный ASR на MPS в замерах быстрее CPU в 4–29×. Backend, frontend и MCP работают в контейнерах; `ffmpeg` для нормализации аудио и Node для сборки фронтенда нативно не нужны.

## Требования

- macOS на Apple Silicon (проверено: M4 Max, 48 GB, macOS 27.0.1).
- Docker Desktop с Compose v2.
- ~3 GB свободного диска на модели (v3_e2e_rnnt ≈ 428 MB, VAD ≈ 5 MB, sherpa ≈ 30 MB) плюс образы.
- **LM Studio** (по умолчанию) с моделью `qwen/qwen3.8-27b` на `http://localhost:1234/v1`, либо Ollama, либо любой OpenAI-совместимый endpoint. Без LLM работают все функции, кроме AI-анализа: вместо выдуманных ответов API вернёт `LLM_UNAVAILABLE`.
- `uv` устанавливается скриптом bootstrap; отдельно ставить не нужно.

## Быстрый старт

```bash
make bootstrap    # uv, Python 3.12, зависимости, .env с токенами, клон GigaAM
make models       # веса GigaAM-v3 + sherpa-onnx (проверка SHA256)
```

Запустите LM Studio, загрузите модель `qwen/qwen3.8-27b` и включите локальный сервер на порту `1234` (Developer → Start Server). Проверка:

```bash
curl http://127.0.0.1:1234/v1/models
```

Альтернатива — Ollama (`ollama serve`, модель из `LLM_MODEL`, провайдер `LLM_PROVIDER=ollama`).

Затем в новом терминале:

```bash
make up           # нативный ASR + backend + frontend + mcp-server
open http://127.0.0.1:8085
```

`make up` сам запускает нативный ASR в фоне и ждёт его готовности. Остановить всё: `make down` (гасит и ASR). Логи: `make logs`; логи ASR — `data/logs/asr.log`.

> Сборка Docker-образов ставит Python-зависимости из зеркала PyPI (`pypi.tuna.tsinghua.edu.cn`) с проверкой хэшей из `requirements.txt`: в некоторых сетях `files.pythonhosted.org` недоступен из контейнеров. Переопределить зеркало: `docker compose build --build-arg PIP_INDEX_URL=https://pypi.org/simple`.

### Порты

| Сервис | Адрес | Доступ |
|---|---|---|
| UI | http://127.0.0.1:8085 | только loopback |
| Backend API | http://127.0.0.1:8000/api/v1 | Bearer `API_TOKEN` |
| MCP (Streamable HTTP) | http://127.0.0.1:8200/mcp | Bearer `MCP_TOKEN` |
| ASR (нативный) | http://127.0.0.1:8100/v1 | Bearer `ASR_TOKEN` |
| Ollama | http://127.0.0.1:11434 | локально |

Токены генерируются в `.env` при `make bootstrap`. `.env` в git не попадает.

### Автозапуск ASR вместе с контейнерами

MPS недоступен внутри Docker, поэтому ASR обязан работать нативным процессом. Чтобы не запускать его вручную:

- `make up` / `make down` — поднимают и гасят ASR вместе с контейнерами;
- `make asr-start` / `make asr-stop` / `make asr-status` — управление фоновым ASR;
- `make asr` — ASR в переднем плане (для отладки).

Для запуска и остановки через Docker Desktop, без `make`, установите фоновый наблюдатель:

```bash
make asr-agent-install
```

LaunchAgent следит за backend-контейнером: при его старте поднимает ASR, а через 45 секунд после остановки — гасит. Удалить наблюдатель: `make asr-agent-uninstall`. Журнал — `data/logs/asr-watch.log`. Наблюдатель не работает, если Docker Desktop не запущен; сам ASR при этом не стартует.

## Возможности

- **Диктовка** — запись с микрофона (MediaRecorder, webm/opus), пауза/продолжение, таймер и живая визуализация сигнала. Опционально можно добавить звук вкладки браузера (созвон, вебинар) — `getDisplayMedia` даёт звук вкладки, Web Audio микширует его с микрофоном в один поток. После остановки запись загружается и распознаётся. Это пост-обработка, а не потоковое распознавание: честный streaming для `v3_e2e_rnnt` не поддерживается.
- **Live-протокол** — запись с микрофона с почти-онлайн распознаванием (задержка 1–3 с) и финализацией в обычный транскрипт. Как и в «Диктовке», можно включить «Звук встречи»: звук вкладки браузера с созвоном микшируется с микрофоном и в реальном времени уходит на распознавание.
- **Загрузка** — drag&drop, до 20 файлов, WAV/MP3/M4A/AAC/FLAC/OGG/OPUS/WEBM/MP4, прогресс, очередь, повтор, история.
- **Транскрипт** — сегменты с таймкодами, спикеры и цвета, клик по реплике перематывает плеер, редактирование текста и спикера, поиск, экспорт TXT/SRT/VTT/Markdown/JSON.
- **Диаризация** — sherpa-onnx (pyannote segmentation 3.0 + 3dspeaker eres2net), до 4+ спикеров; число спикеров можно задать вручную; переименование и слияние спикеров; качество и доля `UNKNOWN` пишутся в метаданные.
- **AI-анализ** — 9 типов: краткое и подробное резюме, темы, тезисы, решения, задачи, вопросы, разбор совещания, структура. Строгие JSON-схемы, map-reduce для длинных транскриптов, ретраи и понятные ошибки. Отчёты встроены прямо на страницу транскрипта; кнопка «Добавить в текст» переносит результат в итоговый текст отдельным сегментом спикера `AI`.
- **MCP** — 20 tools, 5 resources, 5 prompts; Streamable HTTP и stdio; Bearer-аутентификация; доступ к файлам только через backend и каталог `data/inbox`.

## MCP

Подробности — [docs/mcp.md](docs/mcp.md). Подключение Claude Code:

```bash
set -a && source .env && set +a
claude mcp add --transport http gigam-audio http://127.0.0.1:8200/mcp \
  --header "Authorization: Bearer $MCP_TOKEN"
```

Проверка ключевых инструментов, ресурсов, промптов и auth официальным SDK:

```bash
make mcp-smoke
```

## API

Полный контракт — [docs/api.md](docs/api.md). OpenAPI-схема: http://127.0.0.1:8000/openapi.json, интерактивная документация: http://127.0.0.1:8000/docs (доступны только с loopback; сами данные защищены токеном).

## Конфигурация

Все параметры — в `.env` (шаблон [.env.example](.env.example)). Ключевые:

| Переменная | Назначение |
|---|---|
| `API_TOKEN`, `MCP_TOKEN`, `ASR_TOKEN` | независимые Bearer-токены |
| `ASR_DEVICE` | `mps` (по умолчанию) или `cpu` |
| `ASR_MODEL_NAME` | `v3_e2e_rnnt` |
| `LLM_PROVIDER` | `openai_compatible` (LM Studio) или `ollama` |
| `LLM_MODEL`, `OPENAI_BASE_URL` | модель и адрес LM Studio/OpenAI-совместимого сервера |
| `OLLAMA_URL` | адрес Ollama, если выбран этот провайдер |
| `SHERPA_SEG_MODEL`, `SHERPA_EMB_MODEL` | пути к моделям диаризации |
| `JOB_CONCURRENCY` | параллелизм очереди (по умолчанию 1) |
| `UPLOAD_MAX_BYTES`, `MAX_DURATION_SEC` | лимиты загрузки и длительности |

Локальный запуск без Docker (ASR + backend + MCP нативно):

```bash
make asr
make backend
make mcp
```

Скрипты сами подставляют абсолютные пути к `./data` и `./models` и адреса `127.0.0.1`, не затрагивая `.env` для Docker.

### Ollama в контейнере

```bash
OLLAMA_URL=http://ollama:11434 docker compose --profile ollama up -d
docker compose exec ollama ollama pull gemma4:31b-mlx
```

### LM Studio по сети

LM Studio можно использовать с другого компьютера в локальной сети:

```bash
OPENAI_BASE_URL=http://192.168.1.101:1234/v1 docker compose up -d
```

В этом режиме текст транскриптов уходит по сети на указанный хост — используйте только доверенную сеть. По умолчанию система обращается к LM Studio на этой же машине через `host.docker.internal`.

### ASR на CPU в контейнере (резерв)

```bash
ASR_URL=http://asr:8100 docker compose --profile asr-cpu up -d --build
```

Этот профиль заметно медленнее нативного MPS и предназначен как запасной вариант.

Если backend в Docker не видит нативный ASR на `host.docker.internal:8100`, задайте в `.env` `ASR_BIND=0.0.0.0` и перезапустите `make asr`. Порт остаётся защищён `ASR_TOKEN`, но становится доступен в локальной сети — используйте это только в доверенной сети.

## Архитектура и данные

- `asr-service/` — нативный FastAPI + GigaAM; очередь задач, VAD-нарезка длинных файлов, word timestamps, отмена, прогресс.
- `backend/` — FastAPI, SQLAlchemy 2.0 + SQLite (WAL), очередь задач, SSE, диаризация и выравнивание, экспорт, LLM-анализ.
- `mcp-server/` — MCP SDK 2.3.0; тонкий адаптер над backend, без прямого доступа к БД.
- `frontend/` — React 19 + TypeScript + Vite; nginx проксирует `/api` и добавляет токен, в JS токен не попадает. В dev-режиме (`npm run dev` в `frontend/`) то же самое делает vite-прокси: читает `API_TOKEN` из корневого `.env` и подставляет `Authorization: Bearer …`; адрес backend задаётся `DEV_BACKEND_URL` (по умолчанию `http://127.0.0.1:8000`).
- `data/` — `app.db`, `uploads/`, `normalized/`, `exports/`, `inbox/`; `models/` — веса.
- `vendor/GigaAM` — официальный репозиторий, зафиксированный коммит.

Обмен аудио backend ↔ ASR идёт через общий каталог `./data` по относительным путям с защитой от выхода за пределы каталога.

## Безопасность

- Все порты опубликованы только на `127.0.0.1`; сервисы слушают loopback (внутри compose — сеть Docker).
- Три независимых токена, сравнение через `hmac.compare_digest`, токены не логируются.
- Пути валидируются (`safe_join`, запрет `..`, абсолютных путей, NUL, symlink-побега).
- MCP-агент не имеет произвольного доступа к ФС: загрузка — base64 с лимитом 100 MB либо файл строго из `data/inbox`.
- Загрузка: whitelist расширений, проверка контейнера/кодека, лимит размера и длительности, дедупликация по SHA256.
- Текст транскрипта в промптах помечен как данные; LLM не может инициировать вызовы инструментов из содержимого записи.
- `no-new-privileges`, `cap_drop: ALL`, non-root UID 10001 для backend и MCP.

## Ограничения (честно)

- `v3_e2e_rnnt` не является потоковой моделью. Диктовка — запись с последующей обработкой. Опция `v4_rnnt` в план входила как эксперимент, но в этой сборке не реализована.
- Диаризация ошибается на перекрывающейся речи и шуме; число спикеров лучше указывать вручную. Качество фиксируется в `diarization_meta`.
- Модель обучена на русском; на других языках результат ненадёжен.
- LLM-анализ зависит от локальной модели: качество и скорость определяются Ollama и выбранной моделью.
- Совместимость с Hermes по конфигурации подготовлена, но сквозная проверка с Hermes в этом проекте не выполнялась — см. [docs/mcp.md](docs/mcp.md).

## Тесты и метрики

```bash
make test           # unit + интеграционные: выравнивание, экспорт, безопасность, API
make mcp-smoke      # реальные вызовы MCP через официальный SDK
```

Результаты PoC и методика — [docs/benchmarks.md](docs/benchmarks.md): WER 2.27% (CER 1.02%) на 20 клипах Golos Crowd, MPS 82× realtime на коротком файле и 211× на 5-минутном, RSS ≈ 1.05 GB.
