"""HTTP routes for categorization, recurring charges, anomalies and questions."""
from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterator

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from engine.ledger.db import connect

from . import anomalies as anomalies_mod
from . import ask as ask_mod
from . import categorize as categorize_mod
from . import llm
from . import recurring as recurring_mod

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


class AskBody(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)


class CategorizeBody(BaseModel):
    limit: int | None = Field(default=200, ge=0, le=10_000)  # keeps one request short; the CLI has no cap
    dry_run: bool = False


def _sse(events: Iterator[dict]) -> Iterator[bytes]:
    try:
        for ev in events:
            yield f"data: {json.dumps(ev, default=str)}\n\n".encode()
    except Exception as e:  # the stream has already started: report in-band
        log.warning("ask stream failed: %s", type(e).__name__)
        yield b'data: {"type": "error", "message": "Internal error while answering."}\n\n'


@router.post("/ask")
def ask(body: AskBody):
    if not llm.claude_available():
        raise HTTPException(503, llm.MISSING_KEY_MESSAGE)
    return StreamingResponse(_sse(ask_mod.stream_answer(body.question)), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/recurring")
def recurring(include_inactive: bool = False):
    with connect() as conn:
        return recurring_mod.recurring(conn, include_inactive)


@router.get("/anomalies")
def anomalies(days: int = Query(90, ge=1, le=3650), month: str | None = None):
    if month and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise HTTPException(422, "month must be YYYY-MM")
    with connect() as conn:
        return anomalies_mod.anomalies(conn, days, month)


@router.post("/categorize/run")
def categorize_run(body: CategorizeBody | None = None):
    body = body or CategorizeBody()
    return categorize_mod.run(limit=body.limit, dry_run=body.dry_run).summary()
