from __future__ import annotations

from pathlib import Path

import pytest

from app.config import Settings
from app.core.errors import AppError
from app.core.security import safe_join, verify_token


def test_safe_join_accepts_nested(tmp_path: Path) -> None:
    assert safe_join(tmp_path, "uploads/файл.wav") == (tmp_path / "uploads/файл.wav")


@pytest.mark.parametrize("value", ["/etc/passwd", "../secret", "a/../../b", "x\x00y", ""])
def test_safe_join_rejects_escape(tmp_path: Path, value: str) -> None:
    with pytest.raises(AppError) as err:
        safe_join(tmp_path, value)
    assert err.value.code == "PATH_FORBIDDEN"


def test_safe_join_rejects_symlink_escape(tmp_path: Path) -> None:
    outside = tmp_path.parent / "outside.txt"
    outside.write_text("secret")
    link = tmp_path / "link.txt"
    link.symlink_to(outside)
    with pytest.raises(AppError):
        safe_join(tmp_path, "link.txt")


def test_verify_token() -> None:
    settings = Settings(api_token="good-token")
    verify_token("Bearer good-token", settings)
    with pytest.raises(AppError) as err:
        verify_token("Bearer bad", settings)
    assert err.value.status == 401
    with pytest.raises(AppError):
        verify_token(None, settings)
    with pytest.raises(AppError):
        verify_token("Basic good-token", settings)
