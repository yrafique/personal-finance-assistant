"""Bills, pay, card payments and statements on a calendar, and where the chequing balance is heading.

Nothing here is entered by hand. Past events are ledger rows; future ones repeat what the ledger already shows on a
schedule (engine/intel/recurring.py), plus the loans table and the statement cycle of each account.
"""
from __future__ import annotations

from datetime import date, timedelta

from engine.intel.ledger import add_months, load
from engine.intel.recurring import VARIABLE_BILLS, detect, next_date
from engine.ledger import loans, queries

LATE_AFTER_DAYS = 3      # a bill can post a few days after its usual date
SOON_DAYS = 3
EXPECTED = ("bill", "income", "loan", "payment_due")   # missing one of these is worth an alert
KIND_FOR_FLOW = {"income": "income", "own_transfer": "transfer"}
ASSUMPTIONS = (
    "Only money that repeats on a schedule is included: everyday purchases from chequing are not.",
    "A repeating amount is the latest one; for utilities and phone, the average of the last three.",
    "Each card is paid in full about when it usually is. Later months assume the same amount again.",
)


def events(conn, first: date, last: date, today: date) -> list[dict]:
    accounts = {a["id"]: a for a in queries.accounts(conn)}
    rows = load(conn)
    by_id = {t.id: t for t in rows}
    loan_payments = {r[0] for r in conn.execute("SELECT t.id FROM transactions t JOIN transactions o ON o.id = t.pair_id"
                                                " WHERE o.source = 'loan'")}
    out: list[dict] = []

    def add(day: date, kind: str, title: str, cents: int | None, account_id: str, *, txn=None, cadence=None,
            category=None, note=None, estimated=True, confidence=0.9, key=None) -> None:
        if not first <= day <= last:
            return
        account = accounts[account_id]
        known_to = max(filter(None, (account["coverage_end"], account["bank_as_of"])), default="")
        if txn or (kind == "statement_close" and not estimated):
            status = "paid"
        elif day < today:
            late = kind in EXPECTED and known_to >= (day + timedelta(LATE_AFTER_DAYS)).isoformat()
            status = "overdue" if late else "unverified"
        else:
            status = "due_soon" if (day - today).days <= SOON_DAYS else "upcoming"
        out.append({"id": f"{kind}:{key or title}:{day}", "date": day.isoformat(), "kind": kind, "title": title,
                    "amount_cents": cents, "account_id": account_id, "account_name": account["name"], "status": status,
                    "estimated": estimated, "confidence": confidence, "cadence": cadence, "category": category,
                    "note": note, "txn_id": txn})

    for flow in ("spend", "income", "own_transfer"):
        for s in detect([t for t in rows if t.id not in loan_payments], flow=flow):
            kind, latest = KIND_FOR_FLOW.get(flow, s.kind), by_id[s.txn_ids[-1]]
            shown = {"title": s.merchant, "cadence": s.cadence, "category": s.category, "key": latest.id}
            for tid in s.txn_ids:
                t = by_id[tid]
                add(t.date, kind, cents=t.amount_cents, account_id=t.account_id, txn=tid, estimated=False, **shown)
            before, day = latest.date, date.fromisoformat(s.next_date)
            cents = s.avg_cents if s.category in VARIABLE_BILLS else s.last_cents
            while day <= last:
                add(day, kind, cents=cents, account_id=latest.account_id, **shown)
                before, day = day, next_date(day, s.cadence, before)

    for loan in loans.overview(conn):
        paid = conn.execute("SELECT o.* FROM transactions t JOIN transactions o ON o.id = t.pair_id WHERE t.account_id = ?"
                            " AND t.source = 'loan' ORDER BY o.posted_date", (loan["id"],)).fetchall()
        for r in paid:
            add(date.fromisoformat(r["posted_date"]), "loan", loan["name"], r["amount_cents"], r["account_id"], txn=r["id"],
                estimated=False)
        for p in loan["schedule"] or []:
            add(date.fromisoformat(p["date"]), "loan", loan["name"], -p["payment_cents"],
                paid[-1]["account_id"] if paid else loan["id"], confidence=0.95, cadence="monthly",
                note=f"${p['balance_cents'] / 100:,.2f} left after it")

    for a in accounts.values():
        periods = conn.execute("SELECT period_start, period_end FROM statement_coverage WHERE account_id = ? AND"
                               " recon_status != 'failed' AND period_end IS NOT NULL ORDER BY period_end", (a["id"],)).fetchall()
        for p in periods:
            add(date.fromisoformat(p["period_end"]), "statement_close", f"{a['name']} statement", None, a["id"], estimated=False)
        if periods:
            end = date.fromisoformat(periods[-1]["period_end"])
            month_end = (end + timedelta(1)).day == 1
            for n in range(1, 14):
                day = add_months(end + timedelta(1), n) - timedelta(1) if month_end else add_months(end, n)
                add(day, "statement_close", f"{a['name']} statement", None, a["id"], confidence=0.8)
        if a["type"] == "credit":
            _card_payments(conn, a, periods, last, add)
    order = {"income": 0, "statement_close": 2}
    return sorted(out, key=lambda e: (e["date"], order.get(e["kind"], 1), e["title"]))


def _card_payments(conn, card, periods, last: date, add) -> None:
    paid = conn.execute("SELECT o.* FROM transactions t JOIN transactions o ON o.id = t.pair_id WHERE t.account_id = ?"
                        " AND t.is_stale = 0 AND t.amount_cents > 0 ORDER BY o.posted_date", (card["id"],)).fetchall()
    for r in paid:
        add(date.fromisoformat(r["posted_date"]), "payment_due", f"{card['name']} payment", r["amount_cents"],
            r["account_id"], txn=r["id"], estimated=False)
    if not paid or not periods:
        return
    owed, note = card["balance_cents"] if card["balance_source"] == "statement" else None, "The last statement's balance"
    if owed is None:
        owed, note = -conn.execute("SELECT COALESCE(SUM(amount_cents), 0) FROM transactions WHERE account_id = ? AND"
                                   " is_stale = 0 AND flow IN ('spend', 'refund') AND posted_date BETWEEN ? AND ?",
                                   (card["id"], *periods[-1])).fetchone()[0], "The last statement's purchases"
    if owed <= 0:
        return
    day, n = date.fromisoformat(paid[-1]["posted_date"]), 1
    while (due := add_months(day, n)) <= last:
        add(due, "payment_due", f"{card['name']} payment", -owed, paid[-1]["account_id"], confidence=0.7 if n == 1 else 0.4,
            cadence="monthly", note=f"{note}, on the day you usually pay" if n == 1 else "Assumes the same amount again")
        n += 1


def cashflow(conn, last: date, today: date) -> dict:
    """The chequing balance at the end of each day from today, if every scheduled event happens."""
    banks = [a for a in queries.accounts(conn) if a["type"] == "depository" and a["balance_cents"] is not None]
    if not banks:
        return {"points": [], "assumptions": []}
    a = max(banks, key=lambda a: a["transaction_count"])
    as_of, balance = date.fromisoformat(a["as_of"]), a["balance_cents"]
    changes: dict[str, int] = {}
    for e in events(conn, as_of + timedelta(1), last, today):
        if e["account_id"] == a["id"] and e["status"] not in ("paid", "overdue") and e["amount_cents"]:
            changes[e["date"]] = changes.get(e["date"], 0) + e["amount_cents"]
    points, day = [], as_of + timedelta(1)
    while day <= last:
        delta = changes.get(day.isoformat(), 0)
        balance += delta
        if day >= today:
            points.append({"date": day.isoformat(), "balance_cents": balance, "delta_cents": delta})
        day += timedelta(1)
    low = min(points, key=lambda p: p["balance_cents"], default=None)
    return {"account_id": a["id"], "account_name": a["name"], "start_balance_cents": a["balance_cents"], "start_as_of": a["as_of"],
            "points": points, "low_point": low, "first_negative_date": next((p["date"] for p in points if p["balance_cents"] < 0), None),
            "assumptions": list(ASSUMPTIONS)}
