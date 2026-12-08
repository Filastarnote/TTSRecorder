# Резервный CPU-профиль ASR (без MPS). Основной режим — нативный ASR на macOS.
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTORCH_ENABLE_MPS_FALLBACK=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

COPY vendor/GigaAM /opt/GigaAM
COPY asr-service/pyproject.toml /opt/asr-pyproject.toml

RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        torch==2.11.0 torchaudio==2.11.1 \
    && pip install --no-cache-dir \
        "fastapi>=0.115" "uvicorn[standard]>=0.32" "pydantic-settings>=2.6" \
        "psutil>=6.0" "httpx>=0.28" "imageio-ffmpeg>=0.6" "soundfile>=0.13" \
        "numpy>=2.0" "av>=13.0" \
    && pip install --no-cache-dir -e /opt/GigaAM

WORKDIR /app
COPY asr-service/app ./app
COPY asr-service/fixtures ./fixtures

RUN useradd --uid 10001 --create-home app \
    && mkdir -p /data /models \
    && chown -R app:app /app /data

USER app
EXPOSE 8100

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8100/v1/health >/dev/null || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]