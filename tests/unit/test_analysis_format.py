from __future__ import annotations

from app.summarization.format import format_analysis


def test_short_summary() -> None:
    text = format_analysis("short_summary", {"summary": "Обсудили запуск."})
    assert text == "AI-анализ (краткое резюме): Обсудили запуск."


def test_action_items_include_assignee_and_due() -> None:
    text = format_analysis(
        "action_items",
        {"items": [{"task": "Подготовить отчёт", "assignee": "Анна", "due_date": "пятница"}]},
    )
    assert "Подготовить отчёт" in text
    assert "Анна" in text
    assert "пятница" in text


def test_structure_has_timestamps() -> None:
    text = format_analysis(
        "structure",
        {"sections": [{"title": "Введение", "summary": "Контекст", "start_sec": 65}]},
    )
    assert "Введение (01:05): Контекст" in text


def test_meeting_review_joins_sections() -> None:
    text = format_analysis(
        "meeting_review",
        {
            "summary": "Встреча прошла.",
            "outcomes": ["Согласовали план"],
            "risks": ["Сроки"],
            "next_steps": ["Запустить пилот"],
        },
    )
    assert "Итоги: Согласовали план" in text
    assert "Риски: Сроки" in text
    assert "Следующие шаги: Запустить пилот" in text


def test_empty_result_returns_empty_string() -> None:
    assert format_analysis("topics", {"topics": []}) == ""
    assert format_analysis("unknown", None) == ""
