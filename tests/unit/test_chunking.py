from __future__ import annotations

from app.summarization.analyzer import _chunk_rows


def _rows(count: int, chars: int) -> list[dict]:
    return [{"idx": i, "text": "я" * chars} for i in range(count)]


def test_chunks_respect_budget_and_order() -> None:
    rows = _rows(5, 300)  # ~100 токенов на строку
    chunks = _chunk_rows(rows, chunk_tokens=250)
    assert len(chunks) == 3
    assert [row["idx"] for chunk in chunks for row in chunk] == [0, 1, 2, 3, 4]
    assert all(chunk for chunk in chunks)


def test_single_chunk_when_small() -> None:
    rows = _rows(3, 30)
    chunks = _chunk_rows(rows, chunk_tokens=1000)
    assert len(chunks) == 1
    assert len(chunks[0]) == 3


def test_empty_rows() -> None:
    assert _chunk_rows([], chunk_tokens=100) == []
