"""Subscriptions and recurring bills: merchant + cadence + amount tolerance.

Signed cents throughout (negative = money out), so ``avg_cents`` and ``monthly_cents`` are negative.
"""
from __future__ import annotations

import sqlite3
import statistics
from dataclasses import asdict, dataclass, field
from datetime import date, timedelta

from .ledger import LTxn, add_months, load

# name, nominal days, accepted interval range for one period
CADENCES = (
    ("weekly", 7, (6, 8)),
    ("biweekly", 14, (12, 16)),
    ("semimonthly", 15.21875, (12, 19)),
    ("monthly", 30.4375, (26, 35)),
    ("bimonthly", 60.875, (55, 67)),
    ("quarterly", 91.3125, (84, 99)),
    ("semiannual", 182.625, (172, 194)),
    ("annual", 365.25, (350, 381)),
)
BILL_CATEGORIES = {"Rent", "Utilities", "Phone & Internet", "Insurance", "Loan Payment", "Interest", "Bank Fees",
                   "Taxes & Government"}
VARIABLE_BILLS = {"Utilities", "Phone & Internet"}
# Day-to-day spending that repeats but is not a subscription unless the amount is fixed.
HABIT_CATEGORIES = {"Groceries", "Dining Out", "Food Delivery", "Coffee", "Gas", "Rideshare & Car Share",
                    "Alcohol", "Parking", "Shopping", "Online Shopping", "Home", "Clothing", "Pharmacy", "Entertainment"}


@dataclass
class Recurring:
    merchant: str
    cadence: str
    avg_cents: int
    monthly_cents: int
    last_date: str
    next_date: str
    count: int
    category: str | None = None
    kind: str = "subscription"
    active: bool = True
    last_cents: int = 0
    previous_cents: int = 0
    txn_ids: list[str] = field(default_factory=list)

    def public(self) -> dict:
        d = asdict(self)
        d.pop("txn_ids")
        return d


def _cluster_amounts(txns: list[LTxn], tol: float) -> list[list[LTxn]]:
    """Group charges whose amounts are within tol (relative) or $2 of the running cluster median."""
    clusters: list[list[LTxn]] = []
    for t in sorted(txns, key=lambda t: abs(t.amount_cents)):
        a = abs(t.amount_cents)
        if clusters:
            med = statistics.median(abs(x.amount_cents) for x in clusters[-1])
            if abs(a - med) <= max(tol * med, 200):
                clusters[-1].append(t)
                continue
        clusters.append([t])
    return [sorted(c, key=lambda t: (t.date, t.id)) for c in clusters]


def _cadence(dates: list[date]) -> tuple[str, float] | None:
    """(name, period_days) if the dates follow one cadence, allowing one missed period."""
    uniq = sorted(set(dates))
    if len(uniq) < 2:
        return None
    gaps = [(b - a).days for a, b in zip(uniq, uniq[1:])]
    med = statistics.median(gaps)
    for name, period, (lo, hi) in CADENCES:
        regular = sum(1 for g in gaps if lo <= g <= hi or 2 * lo <= g <= 2 * hi) / len(gaps)
        if lo <= med <= hi and regular >= 0.7:
            return name, period
    return None


def next_date(last: date, cadence: str, previous: date) -> date:
    """The date after ``last``. Twice a month (say the 15th and the 28th) repeats the date before it a month on."""
    if cadence == "semimonthly":
        return add_months(previous, 1)
    months = {"monthly": 1, "bimonthly": 2, "quarterly": 3, "semiannual": 6, "annual": 12}.get(cadence)
    return add_months(last, months) if months else last + timedelta(days=7 if cadence == "weekly" else 14)


def detect(txns: list[LTxn], include_inactive: bool = False, flow: str = "spend") -> list[Recurring]:
    """Series of one flow: charges by default, or deposits (``income``) or outgoing transfers (``own_transfer``)."""
    ref = txns[-1].date if txns else date.today()
    by_merchant: dict[str, list[LTxn]] = {}
    for t in txns:
        if t.flow == flow and (t.amount_cents > 0) == (flow == "income"):
            by_merchant.setdefault(t.merchant, []).append(t)

    found: list[Recurring] = []
    for merchant, items in by_merchant.items():
        if len(items) < 2:
            continue
        cats = [t.category for t in items if t.category]
        category = statistics.mode(cats) if cats else None
        if category == "Cash":
            continue
        tol = 0.45 if category in VARIABLE_BILLS else 0.20
        for cluster in _cluster_amounts(items, tol):
            cad = _cadence([t.date for t in cluster])
            if not cad:
                continue
            name, period = cad
            uniq_dates = len({t.date for t in cluster})
            min_count = 2 if name in ("semiannual", "annual") else 3
            if uniq_dates < min_count:
                continue
            amounts = [abs(t.amount_cents) for t in cluster]
            mean = statistics.fmean(amounts)
            cv = statistics.pstdev(amounts) / mean if mean else 1.0
            if category in HABIT_CATEGORIES and (cv > 0.02 or period < 25):
                continue  # repeated habit (coffee, delivery), not a subscription
            if category not in VARIABLE_BILLS and cv > 0.15:
                continue
            recent = cluster[-3:]
            avg = round(statistics.fmean(t.amount_cents for t in recent))
            last = cluster[-1]
            prev = cluster[-2] if len(cluster) > 1 else last
            nxt = next_date(last.date, name, sorted({t.date for t in cluster})[-2])
            active = (ref - last.date).days <= 1.5 * period + 5
            found.append(Recurring(
                merchant=merchant,
                cadence=name,
                avg_cents=avg,
                monthly_cents=round(avg * 30.4375 / period),
                last_date=last.date.isoformat(),
                next_date=nxt.isoformat(),
                count=len(cluster),
                category=category,
                kind="bill" if category in BILL_CATEGORIES else "subscription",
                active=active,
                last_cents=last.amount_cents,
                previous_cents=prev.amount_cents,
                txn_ids=[t.id for t in cluster],
            ))
    if not include_inactive:
        found = [r for r in found if r.active]
    found.sort(key=lambda r: r.monthly_cents)  # most expensive first (most negative)
    return found


def recurring(conn: sqlite3.Connection, include_inactive: bool = False) -> list[dict]:
    return [r.public() for r in detect(load(conn), include_inactive)]
