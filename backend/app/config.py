from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "gigam-audio"
    version: str = "0.1.0"

    data_dir: Path = Path("data")
    db_url: str = ""

    api_token: str = ""
    asr_url: str = "http://127.0.0.1:8100"
    asr_token: str = ""
    asr_timeout_sec: float = 1800.0
    asr_poll_interval_sec: float = 0.4

    job_concurrency: int = 1
    upload_max_bytes: int = 2 * 1024**3
    allowed_extensions: str = "wav,mp3,m4a,aac,flac,ogg,opus,webm,mp4"
    max_duration_sec: float = 8 * 3600

    live_window_sec: float = 5.0
    live_overlap_sec: float = 1.0
    live_max_sec: float = 2 * 3600

    diarization_enabled: bool = True
    sherpa_seg_model: str = "/models/sherpa/sherpa-onnx-pyannote-segmentation-3-0/model.onnx"
    sherpa_emb_model: str = (
        "/models/sherpa/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"
    )
    diarization_cluster_threshold: float = 0.5

    llm_provider: str = "openai_compatible"
    ollama_url: str = "http://127.0.0.1:11434"
    llm_model: str = "Qwen4"
    openai_base_url: str = "http://127.0.0.1:8082/v1"
    openai_api_key: str = ""
    llm_timeout_sec: float = 240.0
    llm_concurrency: int = 2
    llm_context_tokens: int = 32768
    llm_chunk_tokens: int = 6000

    cors_origins: str = "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8085"

    @property
    def data_path(self) -> Path:
        p = self.data_dir.expanduser()
        if not p.is_absolute():
            p = (Path.cwd() / p).resolve()
        return p

    @property
    def database_url(self) -> str:
        if self.db_url:
            return self.db_url
        return f"sqlite:///{self.data_path / 'app.db'}"

    @property
    def allowed_ext_set(self) -> set[str]:
        return {e.strip().lower().lstrip(".") for e in self.allowed_extensions.split(",") if e.strip()}

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def ensure_dirs(self) -> None:
        for name in ("uploads", "normalized", "exports", "inbox", "live"):
            (self.data_path / name).mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    return Settings()
