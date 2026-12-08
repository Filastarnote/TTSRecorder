from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from starlette.requests import Request
from starlette.responses import FileResponse, Response, StreamingResponse

CHUNK = 1 << 20


def _iter_file(path: Path, start: int, end: int) -> Iterator[bytes]:
    with path.open("rb") as handle:
        handle.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            chunk = handle.read(min(CHUNK, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def range_response(path: Path, request: Request, media_type: str, etag: str) -> Response:
    size = path.stat().st_size
    range_header = request.headers.get("range")
    base_headers = {
        "Accept-Ranges": "bytes",
        "ETag": f'"{etag}"',
        "Cache-Control": "no-store",
    }
    if not range_header:
        return FileResponse(path, media_type=media_type, headers=base_headers)

    if not range_header.startswith("bytes=") or "," in range_header:
        return Response(
            status_code=416,
            headers={**base_headers, "Content-Range": f"bytes */{size}"},
        )
    spec = range_header[6:].strip()
    try:
        start_str, end_str = spec.split("-", 1)
        if start_str:
            start = int(start_str)
            end = int(end_str) if end_str else size - 1
        else:
            suffix = int(end_str)
            start = max(0, size - suffix)
            end = size - 1
    except ValueError:
        return Response(
            status_code=416,
            headers={**base_headers, "Content-Range": f"bytes */{size}"},
        )
    if start < 0 or start >= size or end < start:
        return Response(
            status_code=416,
            headers={**base_headers, "Content-Range": f"bytes */{size}"},
        )
    end = min(end, size - 1)
    headers = {
        **base_headers,
        "Content-Range": f"bytes {start}-{end}/{size}",
        "Content-Length": str(end - start + 1),
    }
    return StreamingResponse(
        _iter_file(path, start, end),
        status_code=206,
        media_type=media_type,
        headers=headers,
    )
