from __future__ import annotations

from mcp.server import MCPServer

from app.client import BackendClient
from app.config import Settings


def register(mcp: MCPServer, client: BackendClient, settings: Settings) -> None:
    @mcp.prompt()
    def meeting_protocol(transcript_id: str) -> str:
        """Протокол совещания по транскрипту."""
        return (
            f"Подготовь протокол совещания по транскрипту {transcript_id}.\n"
            f"1. Прочитай ресурс transcript://{transcript_id} и при необходимости "
            f"get_transcript_segments({transcript_id!r}).\n"
            "2. Для структурированных данных вызови analyze_meeting и extract_action_items.\n"
            "3. Оформи протокол в Markdown: дата/участники, повестка, обсуждение, "
            "принятые решения, задачи (ответственный, срок), открытые вопросы.\n"
            "Не добавляй факты, которых нет в транскрипте."
        )

    @mcp.prompt()
    def interview_analysis(transcript_id: str) -> str:
        """Анализ интервью: темы, инсайты, цитаты."""
        return (
            f"Проанализируй интервью {transcript_id}.\n"
            f"Прочитай transcript://{transcript_id}, вызови extract_key_points и "
            "summarize_transcript(style='detailed').\n"
            "Выдели: цель интервью, ключевые темы, инсайты, сильные цитаты с таймкодами, "
            "противоречия, что осталось невыясненным. Указывай таймкоды для каждой цитаты."
        )

    @mcp.prompt()
    def lecture_notes(transcript_id: str) -> str:
        """Конспект лекции с разделами."""
        return (
            f"Составь конспект лекции {transcript_id}.\n"
            f"Прочитай transcript://{transcript_id}, вызови structure_transcript и "
            "extract_key_points.\n"
            "Оформи как учебный конспект: разделы по порядку, определения, примеры, "
            "итоговые выводы, вопросы для самопроверки. Сохраняй таймкоды разделов."
        )

    @mcp.prompt()
    def task_extraction(transcript_id: str) -> str:
        """Извлечение поручений и сроков."""
        return (
            f"Извлеки поручения из транскрипта {transcript_id}.\n"
            "Вызови extract_action_items. Для каждой задачи укажи формулировку, "
            "ответственного (только если назван), срок (только если назван), "
            "приоритет и таймкод. Верни Markdown-таблицу. Если задач нет — так и скажи."
        )

    @mcp.prompt()
    def audio_research(transcript_id: str, focus: str = "") -> str:
        """Исследование содержания аудиозаписи по заданному фокусу."""
        focus_line = f"Фокус исследования: {focus}.\n" if focus else ""
        return (
            f"Проведи исследование содержания записи {transcript_id}.\n"
            f"{focus_line}"
            f"Используй transcript://{transcript_id}/segments, search_transcript и "
            "summarize_transcript.\n"
            "Ответь: о чём запись, какие факты и аргументы звучат, какие источники/имена "
            "упоминаются, что можно проверить дальше. Каждое утверждение сопровождай таймкодом."
        )
