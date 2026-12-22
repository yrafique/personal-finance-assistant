"""Loans: what is still owed, and how much of each payment was interest.

Paying a loan back is not spending. The money was spent when the loan was taken (or it arrived as cash and is spent
later), so counting the payments too would count it twice. A loan is therefore an account of its own:

* its first row is the money borrowed: a purchase, if the lender paid a shop directly, else loan proceeds;
* each payment found on a bank account becomes a transfer to the loan, and only its interest is spending.

Everything here is derived from the ``loans`` table and the ledger, and rebuilt whenever either changes.
"""
from __future__ import annotations

import re
import uuid
from datetime import date

from engine.intel.ledger import add_months
from engine.intel.merchants import squash
from engine.ledger.db import set_categorization

MODEL = "loan"


def _interest(balance: int, apr: float) -> int:
    # shortcut: one month of interest per payment, count days when loans are paid weekly or irregularly
    return round(balance * apr / 1200)


def _payments(conn, loan) -> list:
    text = squash(loan["match_text"])
    return [r for r in conn.execute(
        "SELECT t.id, t.posted_date, t.amount_cents, t.description_raw FROM transactions t JOIN accounts a"
        " ON a.id = t.account_id WHERE t.is_stale = 0 AND a.type != 'loan' AND t.amount_cents < 0 AND t.posted_date > ?"
        " ORDER BY t.posted_date, t.id", (loan["opened_on"],)) if text in squash(r["description_raw"])]


def _put(conn, loan, tid: str, day: str, cents: int, text: str, flow: str, category: str) -> None:
    conn.execute("INSERT INTO transactions(id, account_id, posted_date, amount_cents, description_raw, flow, source,"
                 " source_ref) VALUES (?, ?, ?, ?, ?, ?, 'loan', ?) ON CONFLICT(id) DO UPDATE SET posted_date ="
                 " excluded.posted_date, amount_cents = excluded.amount_cents, description_raw = excluded.description_raw"
                 " WHERE (posted_date, amount_cents, description_raw) !="
                 " (excluded.posted_date, excluded.amount_cents, excluded.description_raw)",
                 (tid, loan["id"], day, cents, text, flow, f"loan:{loan['id']}"))
    if not conn.execute("SELECT 1 FROM categorizations WHERE txn_id = ?", (tid,)).fetchone():
        set_categorization(conn, tid, category, "rule", 1.0, MODEL)


def _drop(conn, ids) -> None:
    for tid in ids:
        for table, column in (("corrections", "txn_id"), ("categorizations", "txn_id"), ("transactions", "id")):
            conn.execute(f"DELETE FROM {table} WHERE {column} = ?", (tid,))


def _loans(conn) -> list:
    return conn.execute("SELECT l.*, a.name FROM loans l JOIN accounts a ON a.id = l.id ORDER BY l.opened_on, l.id").fetchall()


def rebuild(conn) -> dict[str, str]:
    """Write every loan's rows; returns {payment on the bank account: its other half on the loan}."""
    paid: dict[str, str] = {}
    for loan in _loans(conn):
        lid, name, balance = loan["id"], loan["name"], loan["opening_cents"]
        keep = {f"{lid}_open"}
        bought = loan["purchase_category"]
        _put(conn, loan, f"{lid}_open", loan["opened_on"], -balance, f"{name} {'purchase' if bought else 'borrowed'}",
             "spend" if bought else "loan_proceeds", bought or "Loan Proceeds")
        for p in _payments(conn, loan):
            if balance <= 0:
                break
            if p["id"] in paid:
                continue
            interest = _interest(balance, loan["apr"])
            _put(conn, loan, f"{lid}_pay_{p['id']}", p["posted_date"], -p["amount_cents"], f"{name} payment received",
                 "own_transfer", "Transfer")
            keep.add(f"{lid}_pay_{p['id']}")
            if interest:
                _put(conn, loan, f"{lid}_int_{p['id']}", p["posted_date"], -interest, f"{name} interest", "spend", "Interest")
                keep.add(f"{lid}_int_{p['id']}")
            balance += interest + p["amount_cents"]
            paid[p["id"]] = f"{lid}_pay_{p['id']}"
        _drop(conn, [r[0] for r in conn.execute("SELECT id FROM transactions WHERE account_id = ?", (lid,)).fetchall()
                     if r[0] not in keep])
    return paid


def schedule(balance: int, apr: float, payment: int, last: date) -> list[dict] | None:
    """The payments still to come, monthly after ``last``. None when the payment does not even cover the interest."""
    out, n = [], 0
    while balance > 0:
        interest, n = _interest(balance, apr), n + 1
        if payment <= interest:
            return None
        due = min(payment, balance + interest)
        balance += interest - due
        out.append({"date": add_months(last, n).isoformat(), "payment_cents": due, "interest_cents": interest,
                    "balance_cents": balance})
    return out


def overview(conn) -> list[dict]:
    out = []
    for loan in _loans(conn):
        rows = conn.execute("SELECT id, posted_date, amount_cents FROM transactions WHERE account_id = ? AND is_stale = 0"
                            " ORDER BY posted_date", (loan["id"],)).fetchall()
        payments = [r for r in rows if "_pay_" in r["id"]]
        interest = -sum(r["amount_cents"] for r in rows if "_int_" in r["id"])
        balance = max(0, -sum(r["amount_cents"] for r in rows))
        last = payments[-1]["posted_date"] if payments else loan["opened_on"]
        plan = schedule(balance, loan["apr"], loan["payment_cents"], date.fromisoformat(last))
        out.append({**dict(loan), "balance_cents": balance, "payments_made": len(payments), "interest_paid_cents": interest,
                    "principal_paid_cents": sum(r["amount_cents"] for r in payments) - interest,
                    "last_payment": payments[-1]["posted_date"] if payments else None,
                    "interest_left_cents": None if plan is None else sum(p["interest_cents"] for p in plan),
                    "schedule": plan})
    return out


def add(conn, name: str, opened_on: str, opening_cents: int, apr: float, payment_cents: int, match_text: str,
        purchase_category: str | None = None) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "loan"
    lid = f"loan-{slug}-{uuid.uuid4().hex[:4]}"
    conn.execute("INSERT INTO accounts(id, institution, name, type) VALUES (?, 'Loan', ?, 'loan')", (lid, name))
    conn.execute("INSERT INTO loans VALUES (?, ?, ?, ?, ?, ?, ?)",
                 (lid, opened_on, opening_cents, apr, payment_cents, match_text, purchase_category))
    return lid


def remove(conn, lid: str) -> bool:
    """Forget a loan and the rows derived from it. The payments go back to being ordinary bank rows."""
    if not conn.execute("DELETE FROM loans WHERE id = ?", (lid,)).rowcount:
        return False
    _drop(conn, [r[0] for r in conn.execute("SELECT id FROM transactions WHERE account_id = ?", (lid,)).fetchall()])
    conn.execute("DELETE FROM accounts WHERE id = ?", (lid,))
    return True
