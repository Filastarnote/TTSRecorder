from __future__ import annotations

from typing import Any

from app.summarization.prompts import KIND_TITLES


def _time(seconds: float | None) -> str:
    if seconds is None:
        return "—"
    seconds = max(0, int(seconds))
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def _join(items: list[str]) -> str:
    return " • ".join(item for item in items if item)


def format_analysis(kind: str, result: Any) -> str:
    """Превращает JSON-результат анализа в текст для добавления в транскрипт."""
    data = result if isinstance(result, dict) else {}
    body = ""

    if kind == "short_summary":
        body = str(data.get("summary") or "")

    elif kind == "detailed_summary":
        parts = [str(data.get("overall") or "")]
        for section in data.get("sections") or []:
            if isinstance(section, dict):
                title = str(section.get("title") or "").strip()
                summary = str(section.get("summary") or "").strip()
                if title or summary:
                    parts.append(f"{title}: {summary}".strip(": "))
        body = _join(parts)

    elif kind == "topics":
        parts = []
        for topic in data.get("topics") or []:
            if isinstance(topic, dict):
                title = str(topic.get("title") or "").strip()
                description = str(topic.get("description") or "").strip()
                parts.append(f"{title}: {description}".strip(": "))
        body = _join(parts)

    elif kind == "key_points":
        body = _join([
            f"{index}) {point.get('text', '')}"
            for index, point in enumerate(data.get("points") or [], start=1)
            if isinstance(point, dict) and point.get("text")
        ])

    elif kind == "decisions":
        parts = []
        for decision in data.get("decisions") or []:
            if not isinstance(decision, dict) or not decision.get("text"):
                continue
            text = str(decision["text"])
            if decision.get("owner"):
                text += f" (ответственный: {decision['owner']})"
            if decision.get("rationale"):
                text += f" — {decision['rationale']}"
            parts.append(text)
        body = _join(parts)

    elif kind == "action_items":
        parts = []
        for item in data.get("items") or []:
            if not isinstance(item, dict) or not item.get("task"):
                continue
            text = str(item["task"])
            text += f" — ответственный: {item.get('assignee') or 'не указан'}"
            text += f", срок: {item.get('due_date') or 'не указан'}"
            if item.get("priority"):
                text += f", приоритет: {item['priority']}"
            parts.append(text)
        body = _join(parts)

    elif kind == "questions":
        parts = []
        for question in data.get("questions") or []:
            if not isinstance(question, dict) or not question.get("text"):
                continue
            text = str(question["text"])
            if question.get("answer"):
                text += f" — ответ: {question['answer']}"
            elif question.get("answered") is False:
                text += " — без ответа"
            parts.append(text)
        body = _join(parts)

    elif kind == "meeting_review":
        parts = [str(data.get("summary") or "")]
        for key, label in (
            ("outcomes", "Итоги"),
            ("risks", "Риски"),
            ("open_issues", "Открытые вопросы"),
            ("next_steps", "Следующие шаги"),
        ):
            values = [str(value) for value in data.get(key) or [] if str(value).strip()]
            if values:
                parts.append(f"{label}: {'; '.join(values)}")
        body = _join(parts)

    elif kind == "structure":
        parts = []
        for section in data.get("sections") or []:
            if not isinstance(section, dict):
                continue
            title = str(section.get("title") or "").strip()
            summary = str(section.get("summary") or "").strip()
            stamp = ""
            if section.get("start_sec") is not None:
                stamp = f" ({_time(section.get('start_sec'))})"
            parts.append(f"{title}{stamp}: {summary}".strip(": "))
        body = _join(parts)

    body = " ".join(body.split()).strip()
    if not body:
        return ""
    title = KIND_TITLES.get(kind, kind)
    return f"AI-анализ ({title}): {body}"
