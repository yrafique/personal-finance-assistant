"""Local HTTP API. Money is integer cents; negative = money out. Interactive docs at /docs."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, timedelta

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator

from engine import config, upcoming
from engine.intel import report as monthly_report
from engine.intel.config import CATEGORIES, SPEND_CATEGORIES
from engine.intel.llm import auth_mode
from engine.intel.merchants import squash
from engine.intel.router import router as intel_router
from engine.ledger import FLOWS, connect, loans, moneyflow, queries
from engine.ledger.settle import settle
from engine.plaid.router import router as plaid_router


class Correction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: str | None = None
    flow: str | None = None
    note: str | None = Field(None, max_length=500)

    @field_validator("category")
    @classmethod
    def _category(cls, v):
        if v is not None and v not in CATEGORIES:
            raise ValueError("unknown category")
        return v

    @field_validator("flow")
    @classmethod
    def _flow(cls, v):
        if v is not None and v not in FLOWS:
            raise ValueError(f"flow must be one of {', '.join(FLOWS)}")
        return v


class LoanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(..., min_length=1, max_length=60)
    opened_on: date
    opening_cents: int = Field(..., gt=0, le=1_000_000_000)
    apr: float = Field(..., ge=0, lt=100)
    payment_cents: int = Field(..., gt=0, le=1_000_000_000)
    match_text: str = Field(..., max_length=100)
    purchase_category: str | None = None

    @field_validator("match_text")
    @classmethod
    def _match(cls, v):
        if len(squash(v)) < 4:
            raise ValueError("give at least four letters or digits the payment always shows")
        return v

    @field_validator("purchase_category")
    @classmethod
    def _purchase(cls, v):
        if v is not None and v not in SPEND_CATEGORIES:
            raise ValueError("unknown spending category")
        return v


def _month(month: str | None = None) -> str | None:
    if month and not queries.MONTH_RE.match(month):
        raise HTTPException(422, "month must be YYYY-MM")
    return month or None


@contextmanager
def _transaction(conn):
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def db() -> Iterator:
    with connect() as conn:
        yield conn


app = FastAPI(title="Personal Finance Assistant engine")
# A web page you visit could point its own hostname at 127.0.0.1 and read this API; refusing other Host headers stops it.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
app.include_router(intel_router)
app.include_router(plaid_router)


@app.get("/api/health")
def health(conn=Depends(db)):
    return {**queries.health(conn), "claude_auth": auth_mode()}


@app.get("/api/accounts")
def accounts(conn=Depends(db)):
    return queries.accounts(conn)


@app.get("/api/summary")
def summary(month: str | None = Depends(_month), conn=Depends(db)):
    return queries.summary(conn, month or queries.latest_month(conn) or config.today().strftime("%Y-%m"))


@app.get("/api/months")
def months(conn=Depends(db)):
    return queries.months(conn)


@app.get("/api/transactions")
def transactions(month: str | None = Depends(_month), account_id: str | None = None, category: str | None = None,
                 flow: str | None = None, q: str | None = Query(None, max_length=200),
                 limit: int = Query(100, ge=1, le=1000), offset: int = Query(0, ge=0), conn=Depends(db)):
    if flow and flow not in FLOWS:
        raise HTTPException(422, f"flow must be one of {', '.join(FLOWS)}")
    return queries.list_transactions(conn, month, account_id, category, flow, q, limit, offset)


@app.patch("/api/transactions/{txn_id}")
def patch_transaction(txn_id: str, body: Correction, conn=Depends(db)):
    if body.category is None and body.flow is None and body.note is None:
        raise HTTPException(422, "give at least one of category, flow, note")
    item = queries.correct_transaction(conn, txn_id, body.category, body.flow, body.note)
    if item is None:
        raise HTTPException(404, "transaction not found")
    return item


@app.get("/api/categories")
def categories(conn=Depends(db)):
    return queries.categories(conn)


@app.get("/api/coverage")
def coverage(conn=Depends(db)):
    return queries.coverage(conn, config.today())


@app.get("/api/review-queue")
def review_queue(limit: int = Query(100, ge=1, le=1000), offset: int = Query(0, ge=0), conn=Depends(db)):
    return queries.review_queue(conn, limit, offset)


@app.get("/api/reconciliation")
def reconciliation(conn=Depends(db)):
    return queries.reconciliation(conn)


# --- money flow, report, calendar ---------------------------------------------------------------
def _range(first: str = Query(alias="from"), last: str = Query(alias="to")) -> tuple[str, str]:
    if not (queries.MONTH_RE.match(first) and queries.MONTH_RE.match(last)) or first > last:
        raise HTTPException(422, "from and to must be YYYY-MM, in order")
    return first, last


@app.get("/api/flows")
def flows(months: tuple = Depends(_range), conn=Depends(db)):
    return moneyflow.flows(conn, *months)


@app.get("/api/flows/transactions")
def flow_transactions(months: tuple = Depends(_range), node: str | None = None, source: str | None = None,
                      target: str | None = None, conn=Depends(db)):
    return moneyflow.rows_behind(conn, *months, node=node, link=(source, target) if source and target else None)


@app.get("/api/report")
def report(month: str | None = Depends(_month), conn=Depends(db)):
    month = month or monthly_report.last_full_month(conn, config.today())
    return {"month": month, "markdown": monthly_report.report(conn, month) if month else ""}


def _days(first: date = Query(alias="from"), last: date = Query(alias="to")) -> tuple[date, date]:
    if not timedelta(0) <= last - first <= timedelta(400):
        raise HTTPException(422, "from and to must be in order and at most 400 days apart")
    return first, last


@app.get("/api/calendar")
def calendar(days: tuple = Depends(_days), conn=Depends(db)):
    return upcoming.events(conn, *days, config.today())


@app.get("/api/calendar/cashflow")
def cashflow(last: date = Query(alias="to"), conn=Depends(db)):
    if last - config.today() > timedelta(400):
        raise HTTPException(422, "to must be within 400 days")
    return upcoming.cashflow(conn, last, config.today())


# --- loans --------------------------------------------------------------------------------------
@app.get("/api/loans")
def list_loans(conn=Depends(db)):
    return loans.overview(conn)


@app.post("/api/loans", status_code=201)
def add_loan(body: LoanIn, conn=Depends(db)):
    with _transaction(conn):
        lid = loans.add(conn, **{**body.model_dump(), "opened_on": body.opened_on.isoformat()})
        settle(conn)
    return next(x for x in loans.overview(conn) if x["id"] == lid)


@app.delete("/api/loans/{loan_id}")
def remove_loan(loan_id: str, conn=Depends(db)):
    with _transaction(conn):
        if not loans.remove(conn, loan_id):
            raise HTTPException(404, "loan not found")
        settle(conn)
    return {"ok": True}
