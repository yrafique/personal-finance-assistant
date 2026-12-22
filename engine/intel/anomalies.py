"""Anomalies: unusual charges, duplicate charges, price increases on recurring items, and category
spikes against the trailing 3-month median.

Each anomaly: {txn_id, kind, severity, message, amount_cents, posted_date} (+ merchant/category).
"""
from __future__ import annotations

import sqlite3
import statistics
from collections import defaultdict
from datetime import date, timedelta

from .ledger import LTxn, load, prev_month
from .recurring import detect

SEVERITY_RANK = {"high": 0, "medium": 1, "low": 2}


def _dollars(cents: int) -> str:
    return f"${abs(cents) / 100:,.2f}"


def _anomaly(kind, severity, message, t: LTxn | None = None, amount_cents=0, posted_date=None, **extra) -> dict:
    return {
        "txn_id": t.id if t else None,
        "kind": kind,
        "severity": severity,
        "message": message,
        "amount_cents": t.amount_cents if t else amount_cents,
        "posted_date": (t.date.isoformat() if t else posted_date),
        **extra,
    }


def unusual_charges(txns: list[LTxn], since: date) -> list[dict]:
    out = []
    history: dict[str, list[int]] = defaultdict(list)
    all_spend = sorted(abs(t.amount_cents) for t in txns if t.is_spend and t.amount_cents < 0)
    p99 = all_spend[int(0.99 * (len(all_spend) - 1))] if all_spend else 0
    for t in txns:  # chronological: history only contains earlier charges
        if not (t.is_spend and t.amount_cents < 0) or t.category == "Rent":
            continue
        a = abs(t.amount_cents)
        prior = history[t.merchant]
        if t.date >= since:
            if len(prior) >= 4:
                med = statistics.median(prior)
                mad = statistics.median(abs(x - med) for x in prior) or max(1.0, 0.05 * med)
                ranked = sorted(prior)
                p90 = ranked[int(0.9 * (len(ranked) - 1))]
                # Beyond 3x the usual AND well past the merchant's own normal range (p90), by >= $25.
                if a > max(3 * med, med + 6 * mad, 1.5 * p90) and a - med >= 2500:
                    ratio = a / med if med else 99
                    sev = "high" if ratio >= 8 or a - med >= 50000 else "medium" if ratio >= 4 else "low"
                    out.append(_anomaly(
                        "unusual", sev,
                        f"{t.merchant}: {_dollars(a)} is {ratio:.1f}x your usual {_dollars(med)} there",
                        t, merchant=t.merchant, category=t.category))
            elif not prior and a >= max(30000, p99):
                out.append(_anomaly(
                    "unusual", "medium",
                    f"First charge at {t.merchant}: {_dollars(a)} (larger than 99% of your purchases)",
                    t, merchant=t.merchant, category=t.category))
        prior.append(a)
    return out


def duplicate_charges(txns: list[LTxn], since: date, fast_recurring: set[int]) -> list[dict]:
    out = []
    refunds = defaultdict(list)
    for t in txns:
        if t.amount_cents > 0:
            refunds[(t.merchant, t.amount_cents)].append(t.date)
    groups: dict[tuple, list[LTxn]] = defaultdict(list)
    for t in txns:
        if t.is_spend and t.amount_cents < 0 and t.date >= since - timedelta(days=3):
            groups[(t.merchant, t.amount_cents, t.account_id)].append(t)
    for (merchant, amount, _acct), items in groups.items():
        items.sort(key=lambda t: (t.date, t.id))
        for a, b in zip(items, items[1:]):
            if b.date < since or (b.date - a.date).days > 2:
                continue
            if a.id in fast_recurring and b.id in fast_recurring:
                continue
            if any(abs((d - b.date).days) <= 30 for d in refunds.get((merchant, -amount), [])):
                continue  # one of the pair was refunded
            same_day = a.date == b.date
            sev = "low" if abs(amount) < 1000 else ("high" if same_day and abs(amount) >= 5000 else "medium")
            when = "the same day" if same_day else f"{(b.date - a.date).days} day(s) apart"
            out.append(_anomaly(
                "duplicate", sev,
                f"Possible duplicate: two {_dollars(amount)} charges at {merchant} {when}",
                b, merchant=merchant, category=b.category, duplicate_of=a.id))
    return out


def price_increases(txns: list[LTxn], since: date) -> list[dict]:
    out = []
    by_id = {t.id: t for t in txns}
    for r in detect(txns, include_inactive=False):
        if r.kind == "bill" and r.category in ("Utilities", "Phone & Internet"):
            continue  # usage-based bills move every month; spikes catch the big jumps
        series = [by_id[i] for i in r.txn_ids]
        last = series[-1]
        if last.date < since or len(series) < 2:
            continue
        before = [abs(t.amount_cents) for t in series[:-1]][-3:]
        base = statistics.median(before)
        new = abs(last.amount_cents)
        if new - base >= 50 and new >= base * 1.03:
            pct = (new - base) / base * 100
            sev = "medium" if pct >= 20 or new - base >= 1000 else "low"
            out.append(_anomaly(
                "price_increase", sev,
                f"{r.merchant} went up from {_dollars(base)} to {_dollars(new)} (+{pct:.0f}%, {r.cadence})",
                last, merchant=r.merchant, category=r.category))
    return out


def category_spikes(txns: list[LTxn], month: str | None = None) -> list[dict]:
    """Spend per category in `month` vs the median of the 3 months before it (net of refunds)."""
    if not txns:
        return []
    month = month or txns[-1].date.strftime("%Y-%m")
    first_month = min(t.month for t in txns)
    totals: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for t in txns:
        if t.flow in ("spend", "refund"):
            totals[t.month][t.category or "Uncategorized"] -= t.amount_cents
    prior_months = [prev_month(month, k) for k in (1, 2, 3)]
    prior_months = [m for m in prior_months if m >= first_month]
    if len(prior_months) < 2:
        return []
    out = []
    for cat, spent in totals.get(month, {}).items():
        if cat in ("Rent",):
            continue
        base = statistics.median([totals.get(m, {}).get(cat, 0) for m in prior_months])
        excess = spent - base
        if spent <= 0 or excess < 10000:
            continue
        if base > 0 and spent < 1.5 * base:
            continue
        if base <= 0 and spent < 20000:
            continue
        ratio = spent / base if base > 0 else float("inf")
        sev = "high" if ratio >= 3 else "medium" if ratio >= 2 else "low"
        pct = f"+{(ratio - 1) * 100:.0f}%" if base > 0 else "new this month"
        out.append(_anomaly(
            "category_spike", sev,
            f"{cat} spending in {month} was {_dollars(spent)} vs a 3-month median of {_dollars(base)} ({pct})",
            None, amount_cents=-spent, posted_date=month + "-01", category=cat, month=month,
            baseline_cents=-round(base)))
    return out


def detect_all(txns: list[LTxn], window_days: int = 90, month: str | None = None) -> list[dict]:
    """Every anomaly in txns, most severe first."""
    if not txns:
        return []
    ref = txns[-1].date
    since = ref - timedelta(days=window_days)
    fast = set()
    for r in detect(txns, include_inactive=True):
        if r.cadence in ("weekly", "biweekly"):
            fast.update(r.txn_ids)
    out = (unusual_charges(txns, since) + duplicate_charges(txns, since, fast) + price_increases(txns, since)
           + category_spikes(txns, month))
    if month is None:  # the current month is often partial: also check the last complete month
        out += category_spikes(txns, prev_month(ref.strftime("%Y-%m")))
    out.sort(key=lambda a: a["posted_date"], reverse=True)
    out.sort(key=lambda a: SEVERITY_RANK[a["severity"]])
    return out


def anomalies(conn: sqlite3.Connection, window_days: int = 90, month: str | None = None) -> list[dict]:
    return detect_all(load(conn), window_days, month)
