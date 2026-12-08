# HTTP API

Базовый префикс: `/api/v1`. Все маршруты, кроме `GET /health`, требуют заголовок:

```
Authorization: Bearer <API_TOKEN>
```

Ответы — JSON UTF-8. Ошибки — единый конверт:

```json
{"error": {"code": "NOT_FOUND", "message": "Транскрипт не найден", "details": {}}}
```

## Health

| Метод | Путь | Описание |
|---|---|---|
| GET | `/health` | статус backend и БД (без токена) |
| GET | `/health/deps` | доступность ASR, LLM и моделей диаризации |

## Файлы

| Метод | Путь | Описание |
|---|---|---|
| POST | `/files` | загрузка multipart, поле `files`, 1–20 файлов |
| GET | `/files?limit&offset&q` | список файлов |
| GET | `/files/{id}` | метаданные |
| DELETE | `/files/{id}?cascade=true` | удаление файла вместе с задачами/транскриптами |
| GET/HEAD | `/files/{id}/content` | аудио, поддержка HTTP Range, `ETag=sha256` |

Поддерживаются WAV, MP3, M4A, AAC, FLAC, OGG, OPUS, WEBM, MP4. Файл проверяется через PyAV, нормализуется в 16 kHz mono PCM WAV, дедуплицируется по SHA256. Лимиты: 2 GiB на файл, 8 часов длительности.

```bash
set -a && source .env && set +a
curl -s -H "Authorization: Bearer $API_TOKEN" \
  -F "files=@data/inbox/example.wav" \
  http://127.0.0.1:8000/api/v1/files
```

## Задачи распознавания

| Метод | Путь | Описание |
|---|---|---|
| POST | `/jobs` | создать задачи, 202 |
| GET | `/jobs?status&limit&offset` | история |
| GET | `/jobs/{id}` | статус, стадия, прогресс, ошибка, тайминги |
| POST | `/jobs/{id}/cancel` | отмена (на чекпоинтах) |
| POST | `/jobs/{id}/retry` | повтор в статусе `failed`/`cancelled` |
| GET | `/jobs/{id}/events` | журнал событий |
| GET | `/jobs/{id}/events/stream` | SSE-поток прогресса |
| GET | `/jobs/{id}/transcript` | транскрипт; `409 NOT_READY`, пока задача не готова |

Создание:

```bash
curl -s -X POST http://127.0.0.1:8000/api/v1/jobs \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "audio_file_ids": ["<file_id>"],
    "options": {"diarization": true, "language": "ru", "num_speakers": null},
    "model": "v3_e2e_rnnt"
  }'
```

Статусы: `queued → preprocessing → transcribing → diarizing → merging → analyzing → done`, а также `failed`, `cancelled`. Для каждого файла одновременно допускается одна активная задача (`409 ACTIVE_JOBS`). Сейчас поддерживается только `model: "v3_e2e_rnnt"`; другие значения отклоняются с `422`.

SSE:

```bash
curl -N -H "Authorization: Bearer $API_TOKEN" \
  http://127.0.0.1:8000/api/v1/jobs/<job_id>/events/stream
```

## Транскрипты

| Метод | Путь | Описание |
|---|---|---|
| GET | `/transcripts?limit&offset` | история |
| GET | `/transcripts/{id}` | метаданные и полный текст |
| PATCH | `/transcripts/{id}` | `language` |
| GET | `/transcripts/{id}/segments?speaker_id&from_sec&to_sec&limit&offset` | сегменты |
| PATCH | `/segments/{id}` | `text`, `speaker_id`; пересчитывает агрегаты |
| GET | `/transcripts/{id}/speakers` | спикеры и агрегаты |
| PATCH | `/speakers/{id}` | `display_name`, `color` |
| POST | `/transcripts/{id}/speakers/merge` | `target_speaker_id`, `source_speaker_ids[]` |
| GET | `/transcripts/{id}/search?q&limit` | поиск с таймкодами и сниппетами |
| GET | `/transcripts/{id}/export?format=txt\|srt\|vtt\|md\|json&include_speakers=true` | экспорт файлом |

```bash
curl -s -H "Authorization: Bearer $API_TOKEN" \
  "http://127.0.0.1:8000/api/v1/transcripts/<id>/search?q=%D0%B4%D0%B5%D0%B4%D0%BB%D0%B0%D0%B9%D0%BD"

curl -s -H "Authorization: Bearer $API_TOKEN" \
  -o meeting.srt \
  "http://127.0.0.1:8000/api/v1/transcripts/<id>/export?format=srt"
```

## AI-анализ

| Метод | Путь | Описание |
|---|---|---|
| POST | `/transcripts/{id}/analyses` | запуск, 202 |
| GET | `/transcripts/{id}/analyses` | все анализы транскрипта |
| GET | `/analyses/{id}` | статус и результат |
| POST | `/analyses/{id}/retry` | повтор, 202 |
| POST | `/analyses/{id}/append` | добавить готовый результат в итоговый текст |

Тело запуска:

```json
{"kinds": ["short_summary", "action_items"], "force": false}
```

Допустимые `kinds`: `short_summary`, `detailed_summary`, `topics`, `key_points`, `decisions`, `action_items`, `questions`, `meeting_review`, `structure`.

`status`: `queued | running | done | failed`. Результат валидируется строгой Pydantic-схемой; ссылки на несуществующие сегменты отбрасываются. При недоступной LLM — `503 LLM_UNAVAILABLE` без фиктивного результата.

`POST /analyses/{id}/append` превращает JSON-результат в русский текстовый блок (`AI-анализ (<вид>): …`) и добавляет его в конец транскрипта отдельным сегментом от спикера `AI`. Ответ — обновлённый `TranscriptOut`; `revision`, `word_count` и `segment_count` пересчитываются. Повторный вызов с тем же результатом идемпотентен (ревизия не меняется). Если анализ ещё не готов — `409 NOT_READY`.

## Коды ошибок

`VALIDATION_ERROR`, `UNAUTHORIZED`, `NOT_FOUND`, `CONFLICT`, `ACTIVE_JOBS`, `TERMINAL_STATE`, `NOT_READY`, `FILE_TOO_LARGE`, `UNSUPPORTED_MEDIA`, `RANGE_NOT_SATISFIABLE`, `ASR_UNAVAILABLE`, `ASR_TIMEOUT`, `LLM_UNAVAILABLE`, `LLM_TIMEOUT`, `LLM_INVALID_JSON`, `LLM_CONTEXT_OVERFLOW`, `INTERNAL`.

## Пагинация

Все списки возвращают `{items, total, limit, offset}`. `limit` ограничен 200.
