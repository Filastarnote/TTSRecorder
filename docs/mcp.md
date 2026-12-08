# MCP-сервер

MCP SDK: **2.3.0** (жёсткий пин). Сервер — тонкий адаптер: каждый tool реально вызывает backend по HTTP с `API_TOKEN`; собственной БД и прямого доступа к файловой системе у него нет.

## Транспорты

| Транспорт | Запуск | Адрес |
|---|---|---|
| Streamable HTTP | `make up` (контейнер) или `make mcp` | `http://127.0.0.1:8200/mcp` |
| stdio | `MCP_TRANSPORT=stdio make mcp` | stdin/stdout |

HTTP-транспорт защищён Bearer-токеном `MCP_TOKEN`: без заголовка возвращается `401`. Сравнение — `hmac.compare_digest`.

## Подключение Claude Code

```bash
set -a && source .env && set +a
claude mcp add --transport http gigam-audio http://127.0.0.1:8200/mcp \
  --header "Authorization: Bearer $MCP_TOKEN"
```

Проверка:

```bash
claude mcp list
```

Эквивалент `.mcp.json` в проекте:

```json
{
  "mcpServers": {
    "gigam-audio": {
      "type": "http",
      "url": "http://127.0.0.1:8200/mcp",
      "headers": {"Authorization": "Bearer ${MCP_TOKEN}"}
    }
  }
}
```

Claude Code подставляет переменные окружения в `.mcp.json`; сам токен в репозиторий не коммитьте.

## stdio

```bash
MCP_TRANSPORT=stdio BACKEND_URL=http://127.0.0.1:8000 \
  mcp-server/.venv/bin/python -m app.main
```

Для клиента, запускающего процесс сам:

```json
{
  "mcpServers": {
    "gigam-audio": {
      "command": "/Users/<user>/AIProjects/voice-translator/mcp-server/.venv/bin/python",
      "args": ["-m", "app.main"],
      "cwd": "/Users/<user>/AIProjects/voice-translator/mcp-server",
      "env": {
        "MCP_TRANSPORT": "stdio",
        "BACKEND_URL": "http://127.0.0.1:8000",
        "API_TOKEN": "<API_TOKEN>"
      }
    }
  }
}
```

## Hermes

Конфигурация Hermes (`~/.hermes/config.yaml`) поддерживает Streamable HTTP и заголовки:

```yaml
mcp_servers:
  gigam-audio:
    url: http://127.0.0.1:8200/mcp
    headers:
      Authorization: "Bearer <MCP_TOKEN>"
```

Синтаксис приведён по документации Hermes. **Сквозная проверка с Hermes в этом проекте не выполнялась** — не считайте совместимость подтверждённой, пока не выполните `hermes mcp test gigam-audio` в своей установке.

## Tools (20)

| Tool | Аргументы | Что реально делает |
|---|---|---|
| `list_audio_files` | `limit=20, offset=0` | `GET /files` |
| `upload_audio` | `filename`, `content_base64` или `inbox_path` | декодирует base64 (≤100 MB) либо читает файл строго из `data/inbox` и загружает в backend |
| `get_audio_info` | `audio_id` | `GET /files/{id}` |
| `transcribe_audio` | `audio_id, diarization=true, num_speakers, model, wait_seconds=0` | создаёт задачу; при `wait_seconds>0` ждёт терминального статуса |
| `transcribe_microphone_recording` | `audio_id` или `content_base64`, `filename`, `wait_seconds=30` | загружает запись при необходимости и запускает распознавание без диаризации |
| `get_transcription_status` | `job_id` | `GET /jobs/{id}` |
| `get_transcription_result` | `job_id, include_segments=true` | статус и транскрипт/сегменты, если готово |
| `list_transcription_jobs` | `status, limit, offset` | `GET /jobs` |
| `cancel_transcription` | `job_id` | `POST /jobs/{id}/cancel` |
| `get_transcript` | `transcript_id, max_chars=50000, offset_chars=0` | полный текст с пагинацией |
| `search_transcript` | `query, transcript_id?, limit=20` | поиск с таймкодами; без id — по последним 50 транскриптам |
| `get_transcript_segments` | `transcript_id, speaker_id?, from_sec?, to_sec?, limit=100, offset=0` | сегменты с словами и спикерами |
| `get_speakers` | `transcript_id` | спикеры и агрегаты |
| `export_transcript` | `transcript_id, format=txt\|srt\|vtt\|md\|json, include_speakers=true` | экспорт; >256 KB — усечение с флагом `truncated` |
| `summarize_transcript` | `transcript_id, style=short\|detailed, wait_seconds` | запускает `short_summary`/`detailed_summary` и ждёт результат |
| `extract_key_points` | `transcript_id, wait_seconds=180` | `key_points` |
| `extract_action_items` | `transcript_id, wait_seconds=180` | `action_items` |
| `analyze_meeting` | `transcript_id, wait_seconds=240` | `meeting_review`: резюме, участники, повестка, итоги, риски, открытые вопросы, следующие шаги |
| `structure_transcript` | `transcript_id, wait_seconds=180` | `structure` — разделы с таймкодами |
| `system_status` | `deep=false` | backend + ASR + LLM + диаризация; `deep=true` добавляет сырой ответ `/health/deps` |

Ошибки backend транслируются в `ToolError` с кодом (`NOT_FOUND: ...`, `LLM_UNAVAILABLE: ...`). Лимиты: `limit ≤ 200`, ответ ≤ 512 KB, текст — пагинация.

## Resources (5)

| URI | Содержимое |
|---|---|
| `audio://files` | список файлов (JSON) |
| `transcripts://history` | история транскриптов |
| `transcript://{id}` | метаданные + текст до 50 000 символов, `truncated` |
| `transcript://{id}/summary` | последнее готовое краткое резюме или `not_computed` + подсказка вызвать tool |
| `transcript://{id}/segments` | первые 200 сегментов с таймкодами |

## Prompts (5)

| Prompt | Аргументы | Назначение |
|---|---|---|
| `meeting_protocol` | `transcript_id` | протокол совещания |
| `interview_analysis` | `transcript_id` | анализ интервью, цитаты с таймкодами |
| `lecture_notes` | `transcript_id` | конспект лекции |
| `task_extraction` | `transcript_id` | поручения, ответственные, сроки |
| `audio_research` | `transcript_id, focus=""` | исследование записи по фокусу |

Промпты не содержат вызовов инструментов «за агента»: они задают сценарий и ссылаются на ресурсы и tools.

## Smoke-тест

```bash
make mcp-smoke
```

Скрипт подключается официальным Python-клиентом (`mcp.Client` + `streamable_http_client`), проверяет список tools/resources/prompts, читает транскрипт, запускает резюме и проверяет `401` без токена. Требует запущенных backend и MCP.

## Безопасность

- MCP не читает произвольные пути: `inbox_path` разрешён только внутри `data/inbox` (проверка `resolve()` + `is_relative_to`), абсолютные пути и `..` отклоняются.
- В контейнере `./data` смонтирован в MCP только для чтения.
- Токен MCP не совпадает с токеном backend: компрометация агентского доступа не даёт прямого доступа к API.
- Ответы LLM не исполняются как инструкции; транскрипт в промптах помечен как данные.
