from __future__ import annotations

import asyncio
import logging

from sqlalchemy import select

from app.config import Settings
from app.db.base import utcnow
from app.db.models import Job
from app.db.session import SessionLocal
from app.services.pipeline import Pipeline

logger = logging.getLogger("gigam.queue")

TERMINAL = {"done", "failed", "cancelled"}


class JobQueue:
    def __init__(self, settings: Settings, pipeline: Pipeline) -> None:
        self.settings = settings
        self.pipeline = pipeline
        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._tasks: list[asyncio.Task] = []

    def start(self) -> None:
        for _ in range(max(1, self.settings.job_concurrency)):
            self._tasks.append(asyncio.create_task(self._worker(), name="job-worker"))

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()

    async def enqueue(self, job_id: str) -> None:
        await self._queue.put(job_id)

    async def _worker(self) -> None:
        while True:
            job_id = await self._queue.get()
            try:
                await self.pipeline.run(job_id)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                logger.exception("Необработанная ошибка воркера для задачи %s", job_id)
            finally:
                self._queue.task_done()


def recover_interrupted() -> int:
    """Незавершённые после рестарта задачи помечаются failed/INTERRUPTED."""
    session = SessionLocal()
    try:
        jobs = list(session.scalars(select(Job).where(Job.status.notin_(TERMINAL))))
        for job in jobs:
            job.status = "failed"
            job.stage = "interrupted"
            job.error_code = "INTERRUPTED"
            job.error_message = "Backend был перезапущен во время обработки"
            job.finished_at = utcnow()
        session.commit()
        if jobs:
            logger.warning("Помечено прерванных задач: %d", len(jobs))
        return len(jobs)
    finally:
        session.close()
