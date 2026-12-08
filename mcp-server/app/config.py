from __future__ import annotations

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=("../.env", ".env"), env_file_encoding="utf-8", extra="ignore",
        case_sensitive=False,
    )

    backend_url: str = Field(default="http://127.0.0.1:8000", validation_alias="BACKEND_URL")
    api_token: str = Field(default="", validation_alias="API_TOKEN")
    mcp_token: str = Field(default="", validation_alias="MCP_TOKEN")
    host: str = Field(default="127.0.0.1", validation_alias="MCP_HOST")
    port: int = Field(default=8200, validation_alias="MCP_PORT")
    transport: str = Field(default="streamable-http", validation_alias="MCP_TRANSPORT")
    inbox_dir: Path = Field(default=PROJECT_ROOT / "data" / "inbox", validation_alias="INBOX_DIR")
    max_upload_bytes: int = 100 * 1024 * 1024
    max_body_bytes: int = 160 * 1024 * 1024
    request_timeout_sec: float = 120.0
