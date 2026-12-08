from __future__ import annotations

from pydantic import BaseModel


class AsrHealth(BaseModel):
    reachable: bool
    model_loaded: bool = False
    device: str | None = None
    model_name: str | None = None
    torch_version: str | None = None
    load_time_s: float | None = None
    error: str | None = None


class LlmHealth(BaseModel):
    provider: str
    model: str
    reachable: bool
    model_present: bool | None = None
    models: list[str] | None = None
    latency_ms: float | None = None
    error: str | None = None


class DiarizerHealth(BaseModel):
    models_present: bool
    session_ready: bool


class HealthOut(BaseModel):
    status: str
    version: str
    uptime_sec: float
    db: str
    asr: AsrHealth | None = None
    llm: LlmHealth | None = None
    diarizer: DiarizerHealth | None = None
