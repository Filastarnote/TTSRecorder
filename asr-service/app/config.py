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

    data_dir: Path = Field(default=PROJECT_ROOT / "data", validation_alias="DATA_DIR")
    download_root: Path = Field(
        default=PROJECT_ROOT / "models" / "gigaam", validation_alias="ASR_DOWNLOAD_ROOT"
    )
    device: str = Field(default="mps", validation_alias="ASR_DEVICE")
    model_name: str = Field(default="v3_e2e_rnnt", validation_alias="ASR_MODEL_NAME")
    token: str = Field(default="", validation_alias="ASR_TOKEN")
    bind: str = Field(default="127.0.0.1", validation_alias="ASR_BIND")
    port: int = Field(default=8100, validation_alias="ASR_PORT")
    max_concurrency: int = Field(default=1, validation_alias="ASR_MAX_CONCURRENCY")
    selfcheck_wav: Path | None = Field(default=None, validation_alias="ASR_SELFCHECK_WAV")
    segment_max_sec: float = Field(default=30.0, validation_alias="ASR_SEGMENT_MAX_SEC")
    segment_timeout_sec: float = Field(default=120.0, validation_alias="ASR_SEGMENT_TIMEOUT_SEC")

    def resolve(self, path: Path) -> Path:
        path = path.expanduser()
        if not path.is_absolute():
            path = (PROJECT_ROOT / path).resolve()
        return path

    @property
    def data_path(self) -> Path:
        return self.resolve(self.data_dir)

    @property
    def models_path(self) -> Path:
        return self.resolve(self.download_root)
