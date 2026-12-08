from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from sqlalchemy.orm import Session

from app.db.session import get_session
from app.services.asr_client import AsrClient

SessionDep = Annotated[Session, Depends(get_session)]


def get_asr(request) -> AsrClient:  # noqa: ANN001
    return request.app.state.asr
