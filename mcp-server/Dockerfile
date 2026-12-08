FROM python:3.12-slim AS runtime

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_INDEX_URL=${PIP_INDEX_URL}

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# requirements.txt: uv export --project mcp-server --frozen --no-dev --format requirements-txt
COPY mcp-server/requirements.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt

COPY mcp-server/app ./app

RUN useradd --uid 10001 --create-home app \
    && mkdir -p /data \
    && chown -R app:app /app /data

USER app
EXPOSE 8200

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import socket; s=socket.create_connection(('127.0.0.1',8200),3); s.close()" || exit 1

CMD ["python", "-m", "app.main"]