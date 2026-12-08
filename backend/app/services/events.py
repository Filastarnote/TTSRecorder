from __future__ import annotations

import json

from app.db.models import Job, JobEvent


def add_event(
    session,
    job: Job,
    *,
    type: str = "status",
    message: str | None = None,
    progress: int | None = None,
    status_from: str | None = None,
    status_to: str | None = None,
    payload: dict | None = None,
) -> None:
    session.add(
        JobEvent(
            job_id=job.id,
            type=type,
            status_from=status_from,
            status_to=status_to,
            progress=progress,
            message=message,
            payload_json=json.dumps(payload, ensure_ascii=False) if payload else None,
        )
    )
