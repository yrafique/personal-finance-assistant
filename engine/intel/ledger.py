"""Read-side helpers shared by recurring and anomalies."""
from __future__ import annotations

import calendar
import sqlite3
from dataclasses import dataclass
from datetime import date

from .categorize import load_aliases, merchant_of


@dataclass
class LTxn:
    id: str
    account_id: str
    date: date
    amount_cents: int
    merchant: str          # normalized, alias-aware
    category: str | None
    flow: str

    @property
    def is_spend(self) -> bool:
        return self.flow == "spend"

    @property
    def month(self) -> str:
        return self.date.strftime("%Y-%m")


def load(conn: sqlite3.Connection) -> list[LTxn]:
    """Every active transaction, oldest first. A loan's own rows are left out: they repeat its payments."""
    aliases = load_aliases(conn)
    return [LTxn(r["id"], r["account_id"], date.fromisoformat(r["posted_date"]), r["amount_cents"],
                 merchant_of(r["description_raw"], aliases), r["category"], r["flow"])
            for r in conn.execute("SELECT * FROM transactions WHERE is_stale = 0 AND source != 'loan' ORDER BY posted_date, id")]


def add_months(d: date, n: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 + n, 12)
    return date(y, m + 1, min(d.day, calendar.monthrange(y, m + 1)[1]))


def prev_month(month: str, n: int = 1) -> str:
    return add_months(date.fromisoformat(month + "-01"), -n).strftime("%Y-%m")
