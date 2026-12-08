from __future__ import annotations

from mcp.server import MCPServer

from app.client import (
    BackendClient,
    decode_base64,
    guess_mime,
    read_inbox,
)
from app.config import Settings
from app.tools.common import wait_job


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.tool()
    async def list_audio_files(limit: int = 20, offset: int = 0) -> dict:
        """Список загруженных аудиофайлов с метаданными.

        Args:
            limit: Размер страницы (1..200).
            offset: Смещение.
        """
        return await client.list_files(limit=limit, offset=offset)

    @mcp.tool()
    async def upload_audio(
        filename: str,
        content_base64: str | None = None,
        inbox_path: str | None = None,
    ) -> dict:
        """Загрузить аудио в сервис.

        Ровно один источник: content_base64 (до 100 MB) или inbox_path —
        путь относительно data/inbox. Произвольная файловая система недоступна.

        Args:
            filename: Имя файла с расширением (wav/mp3/m4a/flac/ogg/opus/webm/mp4).
            content_base64: Содержимое файла в base64.
            inbox_path: Имя файла внутри data/inbox.
        """
        if bool(content_base64) == bool(inbox_path):
            raise ValueError("Укажите ровно один источник: content_base64 или inbox_path")
        if inbox_path:
            name, content = read_inbox(inbox_path, settings.inbox_dir, settings.max_upload_bytes)
            filename = filename or name
        else:
            content = decode_base64(content_base64 or "", settings.max_upload_bytes)
        result = await client.upload_file(filename, content, guess_mime(filename))
        return {"uploaded": result}

    @mcp.tool()
    async def get_audio_info(audio_id: str) -> dict:
        """Метаданные аудиофайла: длительность, формат, частота, размер."""
        return await client.get_file(audio_id)

    @mcp.tool()
    async def transcribe_audio(
        audio_id: str,
        diarization: bool = True,
        num_speakers: int | None = None,
        model: str = "v3_e2e_rnnt",
        wait_seconds: int = 0,
    ) -> dict:
        """Запустить распознавание аудиофайла. Возвращает job сразу или после ожидания.

        Args:
            audio_id: Идентификатор загруженного файла.
            diarization: Разделять спикеров.
            num_speakers: Известное число спикеров (иначе авто).
            model: Загруженная модель; сейчас поддерживается v3_e2e_rnnt.
            wait_seconds: Сколько секунд ждать завершения (0 — не ждать).
        """
        jobs = await client.create_jobs(
            [audio_id], diarization=diarization, num_speakers=num_speakers, model=model
        )
        job = jobs[0]
        if wait_seconds > 0:
            job = await wait_job(client, job["id"], wait_seconds)
        return {
            "job": job,
            "next": "get_transcription_status / get_transcription_result",
        }

    @mcp.tool()
    async def transcribe_microphone_recording(
        audio_id: str | None = None,
        content_base64: str | None = None,
        filename: str = "recording.webm",
        wait_seconds: int = 30,
    ) -> dict:
        """Обработать запись с микрофона (webm/ogg/wav).

        Если передан audio_id — используется уже загруженная запись,
        иначе content_base64 загружается как новый файл.

        Args:
            audio_id: Идентификатор ранее загруженной записи.
            content_base64: Запись в base64 (если audio_id не задан).
            filename: Имя для новой записи.
            wait_seconds: Сколько ждать завершения распознавания.
        """
        if bool(audio_id) == bool(content_base64):
            raise ValueError("Укажите audio_id или content_base64")
        if audio_id is None:
            content = decode_base64(content_base64 or "", settings.max_upload_bytes)
            uploaded = await client.upload_file(filename, content, guess_mime(filename))
            audio_id = uploaded["items"][0]["id"]
        jobs = await client.create_jobs([audio_id], diarization=False)
        job = await wait_job(client, jobs[0]["id"], wait_seconds)
        return {"job": job}
