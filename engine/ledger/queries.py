"""Read/write queries over the ledger, shared by the HTTP API and the tests.

    income_cents       money in on rows whose flow is 'income'
    gross_spend_cents  money out on rows whose flow is 'spend'
    refunds_cents      sum of rows whose flow is 'refund'
    spend_cents        gross_spend_cents - refunds_cents
    net_cents          income_cents - spend_cents
by_category covers the spend + refund rows, so sum(by_category.cents) == spend_cents. Stale rows never count.
"""
from __future__ import annotations

import re
from datetime import date, timedelta

from engine.intel.config import CATEGORIES
from engine.ledger.settle import settle

ACTIVE = "t.is_stale = 0"
UNCATEGORIZED = "Uncategorized"
REVIEW_THRESHOLD = 0.7
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")

_JOINS = """FROM transactions t
  LEFT JOIN categorizations c ON c.txn_id = t.id AND c.is_current = 1
  LEFT JOIN corrections co ON co.txn_id = t.id"""
ITEM_SELECT = f"""
SELECT t.id, t.account_id, t.posted_date, t.amount_cents, t.currency, t.description_raw, t.category, t.flow,
       CASE WHEN co.category IS NOT NULL THEN 'manual' ELSE c.method END AS method,
       CASE WHEN co.category IS NOT NULL THEN 1.0 ELSE c.confidence END AS confidence,
       CASE WHEN co.category IS NOT NULL THEN NULL ELSE c.model END AS model, co.note, t.source, t.is_pending
{_JOINS}"""


def prev_month(month: str) -> str:
    y, m = int(month[:4]), int(month[5:7])
    return f"{y - (m == 1):04d}-{(m - 2) % 12 + 1:02d}"


def _item(row) -> dict:
    from engine.intel.merchants import normalize_merchant
    return {**dict(row), "merchant": normalize_merchant(row["description_raw"])}


# ------------------------------------------------------------------------------------- totals
_TOTALS = """
       COALESCE(SUM(CASE WHEN flow = 'income' AND amount_cents > 0 THEN amount_cents END), 0) AS income,
       COALESCE(SUM(CASE WHEN flow = 'spend' AND amount_cents < 0 THEN -amount_cents END), 0) AS gross,
       COALESCE(SUM(CASE WHEN flow = 'refund' THEN amount_cents END), 0) AS refunds, COUNT(*) AS n"""


def _totals(r) -> dict:
    spend = r["gross"] - r["refunds"]
    return {"income_cents": r["income"], "spend_cents": spend, "net_cents": r["income"] - spend,
            "gross_spend_cents": r["gross"], "refunds_cents": r["refunds"], "transaction_count": r["n"]}


def latest_month(conn) -> str | None:
    r = conn.execute(f"SELECT MAX(posted_date) FROM transactions t WHERE {ACTIVE}").fetchone()[0]
    return r[:7] if r else None


def _month_totals(conn, month: str) -> dict:
    return _totals(conn.execute(f"SELECT {_TOTALS} FROM transactions t WHERE {ACTIVE}"
                                " AND substr(posted_date, 1, 7) = ?", (month,)).fetchone())


def summary(conn, month: str) -> dict:
    where = f"{ACTIVE} AND substr(t.posted_date, 1, 7) = ?"
    cats = conn.execute(f"""
        SELECT COALESCE(t.category, ?) AS category, SUM(-t.amount_cents) AS cents, COUNT(*) AS count
          FROM transactions t
         WHERE {where} AND ((t.flow = 'spend' AND t.amount_cents < 0) OR t.flow = 'refund')
         GROUP BY 1 ORDER BY cents DESC, category""", (UNCATEGORIZED, month)).fetchall()
    flows = conn.execute(f"""
        SELECT t.flow, SUM(t.amount_cents) AS cents, COUNT(*) AS count FROM transactions t
         WHERE {where} GROUP BY 1 ORDER BY ABS(SUM(t.amount_cents)) DESC, flow""", (month,)).fetchall()
    tot, prev = _month_totals(conn, month), _month_totals(conn, prev_month(month))
    return {"month": month, **tot, "by_category": [dict(r) for r in cats], "by_flow": [dict(r) for r in flows],
            "vs_prev": {"spend_delta_cents": tot["spend_cents"] - prev["spend_cents"],
                        "prev_month": prev_month(month), "prev_spend_cents": prev["spend_cents"]}}


def months(conn) -> list[dict]:
    return [{"month": r["month"], **_totals(r)} for r in conn.execute(
        f"SELECT substr(posted_date, 1, 7) AS month, {_TOTALS} FROM transactions t WHERE {ACTIVE}"
        " GROUP BY 1 ORDER BY 1")]


# ------------------------------------------------------------------------------- transactions
def list_transactions(conn, month=None, account_id=None, category=None, flow=None, q=None,
                      limit: int = 100, offset: int = 0) -> dict:
    where, params = [ACTIVE], []
    for sql, value in (("substr(t.posted_date, 1, 7) = ?", month), ("t.account_id = ?", account_id),
                       ("t.flow = ?", flow), ("COALESCE(t.category, 'Uncategorized') = ?", category)):
        if value:
            where.append(sql)
            params.append(value)
    if q and q.strip():
        like = "%" + re.sub(r"([\\%_])", r"\\\1", q.strip().lower()) + "%"
        where.append("(lower(t.description_raw) LIKE ? ESCAPE '\\' OR lower(COALESCE(t.category, '')) LIKE ? ESCAPE '\\')")
        params += [like, like]
    w = " AND ".join(where)
    total = conn.execute(f"SELECT COUNT(*) FROM transactions t WHERE {w}", params).fetchone()[0]
    rows = conn.execute(f"{ITEM_SELECT} WHERE {w} ORDER BY t.posted_date DESC, t.id LIMIT ? OFFSET ?",
                        (*params, limit, offset))
    return {"total": total, "items": [_item(r) for r in rows]}


def get_transaction(conn, txn_id: str) -> dict | None:
    r = conn.execute(f"{ITEM_SELECT} WHERE t.id = ?", (txn_id,)).fetchone()
    return _item(r) if r else None


def by_ids(conn, ids: list[str]) -> list[dict]:
    wanted = set(ids)
    return [_item(r) for r in conn.execute(f"{ITEM_SELECT} WHERE {ACTIVE} ORDER BY t.posted_date DESC, t.id") if r["id"] in wanted]


def review_queue(conn, limit: int = 100, offset: int = 0) -> dict:
    cond = (f"{ACTIVE} AND co.category IS NULL AND (t.category IS NULL OR c.confidence IS NULL"
            f" OR c.confidence < {REVIEW_THRESHOLD})")
    total = conn.execute(f"SELECT COUNT(*) {_JOINS} WHERE {cond}").fetchone()[0]
    rows = conn.execute(f"{ITEM_SELECT} WHERE {cond} ORDER BY t.posted_date DESC, t.id LIMIT ? OFFSET ?",
                        (limit, offset))
    return {"total": total, "items": [_item(r) for r in rows]}


def correct_transaction(conn, txn_id: str, category=None, flow=None, note=None) -> dict | None:
    """Owner correction: upsert ``corrections`` (fields not given are kept), record a ``manual`` categorization
    when the category is given, settle the flows again when the flow is. Returns the updated item (None if there is no such id)."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        if not conn.execute("SELECT 1 FROM transactions WHERE id = ?", (txn_id,)).fetchone():
            conn.execute("ROLLBACK")
            return None
        conn.execute("""
            INSERT INTO corrections(txn_id, category, flow, note) VALUES (?, ?, ?, ?)
            ON CONFLICT(txn_id) DO UPDATE SET
                category = COALESCE(excluded.category, corrections.category),
                flow = COALESCE(excluded.flow, corrections.flow),
                note = COALESCE(excluded.note, corrections.note),
                updated_at = excluded.updated_at""", (txn_id, category, flow, note))
        if category is not None:
            conn.execute("INSERT INTO categorizations(txn_id, category, method, confidence)"
                         " VALUES (?, ?, 'manual', 1.0)", (txn_id, category))
        if flow is not None:
            settle(conn)   # the other half of a transfer may have to change with it
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return get_transaction(conn, txn_id)


def categories(conn) -> list[str]:
    names = {*CATEGORIES, *(r[0] for r in conn.execute(
        "SELECT category FROM corrections WHERE category IS NOT NULL"
        " UNION SELECT category FROM rules WHERE category IS NOT NULL"))}
    return sorted(names, key=str.lower)


# ------------------------------------------------------------------------------- accounts / coverage
def accounts(conn) -> list[dict]:
    """Accounts with their latest balance (for a card or a loan, the amount owed): the bank's own if the bank feed
    has read one since the last statement, else the closing balance of the last statement that prints one.

    ``unsynced_cents`` checks the bank's figure against the ledger: the bank's balance minus (last statement balance
    + posted rows since). Anything but zero is activity the feed has not delivered yet."""
    out = [dict(r) for r in conn.execute(f"""
        SELECT a.*, b.closing_balance_cents AS balance_cents, b.period_end AS as_of,
               k.balance_cents AS bank_cents, k.fetched_at AS balance_fetched_at, k.as_of AS bank_as_of,
               (SELECT MAX(period_end) FROM statement_coverage s
                 WHERE s.account_id = a.id AND s.recon_status != 'failed') AS coverage_end,
               (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id AND {ACTIVE}) AS transaction_count
          FROM accounts a
          LEFT JOIN statement_coverage b ON b.file = (
                SELECT file FROM statement_coverage s WHERE s.account_id = a.id AND s.recon_status != 'failed'
                   AND s.closing_balance_cents IS NOT NULL ORDER BY s.period_end DESC, s.file DESC LIMIT 1)
          LEFT JOIN bank_balances k ON k.account_id = a.id
         ORDER BY a.type = 'loan', a.institution, a.name""")]
    for a in out:
        sign, bank = -1 if a["type"] in ("credit", "loan") else 1, a.pop("bank_cents")
        statement, as_of = a["balance_cents"], a["as_of"]
        a.update(balance_source="statement" if statement is not None else None, unsynced_cents=None)
        if a["type"] == "loan":
            a.update(balance_source="ledger", as_of=conn.execute(
                "SELECT MAX(posted_date) FROM transactions WHERE account_id = ? AND is_stale = 0", (a["id"],)).fetchone()[0],
                balance_cents=max(0, -conn.execute("SELECT COALESCE(SUM(amount_cents), 0) FROM transactions WHERE"
                                                   " account_id = ? AND is_stale = 0", (a["id"],)).fetchone()[0]))
        elif bank is not None and (as_of is None or a["bank_as_of"] > as_of):
            a.update(balance_source="bank", balance_cents=bank, as_of=a["bank_as_of"])
            if statement is not None:
                since = conn.execute("SELECT COALESCE(SUM(amount_cents), 0) FROM transactions WHERE account_id = ? AND"
                                     " is_stale = 0 AND is_pending = 0 AND posted_date > ?", (a["id"], as_of)).fetchone()[0]
                a["unsynced_cents"] = bank - (statement + sign * since)
    return out


def coverage(conn, today: date, grace_days: int = 31, min_gap_days: int = 4) -> list[dict]:
    """Per account: last statement end and the gaps in statement coverage. A gap is at least ``min_gap_days``
    between two periods (a cycle end moved off a weekend is not a gap); after the last statement, the stretch up
    to today counts as missing once it is longer than ``grace_days``."""
    out = []
    for a in conn.execute("SELECT id, name FROM accounts WHERE id IN (SELECT account_id FROM statement_coverage)"
                          " ORDER BY institution, name").fetchall():
        rows = conn.execute("SELECT period_start, period_end, recon_status, file FROM statement_coverage"
                            " WHERE account_id = ? ORDER BY period_start, period_end", (a["id"],)).fetchall()
        periods = [(date.fromisoformat(r["period_start"]), date.fromisoformat(r["period_end"])) for r in rows
                   if r["recon_status"] != "failed" and r["period_start"] and r["period_end"]]
        missing, covered_to = [], None
        for start, end in periods:
            if covered_to and (start - covered_to).days > min_gap_days:
                missing.append((covered_to + timedelta(1), start - timedelta(1)))
            covered_to = max(covered_to or end, end)
        if covered_to and (today - covered_to).days > grace_days:
            missing.append((covered_to + timedelta(1), today))
        statuses: dict[str, int] = {}
        for r in rows:
            statuses[r["recon_status"]] = statuses.get(r["recon_status"], 0) + 1
        out.append({"account_id": a["id"], "name": a["name"],
                    "first_statement_start": periods[0][0].isoformat() if periods else None,
                    "last_statement_end": covered_to.isoformat() if covered_to else None,
                    "missing_periods": [{"start": s.isoformat(), "end": e.isoformat()} for s, e in missing],
                    "statement_count": len(periods), "recon_status_counts": statuses,
                    "failed_files": [r["file"] for r in rows if r["recon_status"] == "failed"]})
    return out


def reconciliation(conn) -> list[dict]:
    """Every statement file checked against the ledger, to the cent: opening + ledger rows == closing.

    Balances are in the ledger's sign (money owed on a card is negative), so one formula holds for chequing and
    cards. Rows belong to the file they were read from, so a row printed with a date just before its statement's
    opening date still counts in the statement whose balances include it. status: exact | break | no_balance
    (the export prints no balances, so it cannot be checked)."""
    sums = {(r[0]): (r[1], r[2]) for r in conn.execute(
        f"SELECT substr(source_ref, 1, instr(source_ref, '#') - 1), SUM(amount_cents), COUNT(*)"
        f" FROM transactions t WHERE {ACTIVE} GROUP BY 1")}
    out = []
    for r in conn.execute("SELECT s.*, a.type FROM statement_coverage s JOIN accounts a ON a.id = s.account_id"
                          " WHERE s.recon_status != 'failed' ORDER BY s.account_id, s.period_start, s.file"):
        sign = -1 if r["type"] == "credit" else 1
        total, n = sums.get(r["file"], (0, 0))
        if n != r["rows"] and r["period_start"] and r["period_end"]:
            # An overlapping file supplied some of these rows (they are stored once): count the period by date.
            total, n = conn.execute(f"SELECT COALESCE(SUM(amount_cents), 0), COUNT(*) FROM transactions t WHERE {ACTIVE}"
                                    " AND source = 'statement' AND account_id = ? AND posted_date BETWEEN ? AND ?",
                                    (r["account_id"], r["period_start"], r["period_end"])).fetchone()
        opening, closing = r["opening_balance_cents"], r["closing_balance_cents"]
        diff = None if opening is None or closing is None else sign * opening + total - sign * closing
        out.append({"account_id": r["account_id"], "file": r["file"], "period_start": r["period_start"],
                    "period_end": r["period_end"], "opening_cents": None if opening is None else sign * opening,
                    "closing_cents": None if closing is None else sign * closing, "ledger_sum_cents": total,
                    "row_count": n, "diff_cents": diff,
                    "status": "no_balance" if diff is None else "exact" if diff == 0 else "break",
                    "parse_status": r["recon_status"]})
    return out


def health(conn) -> dict:
    n = conn.execute(f"SELECT COUNT(*) FROM transactions t WHERE {ACTIVE}").fetchone()[0]
    last = conn.execute("SELECT finished_at FROM import_batches WHERE status = 'ok'"
                        " ORDER BY finished_at DESC, rowid DESC LIMIT 1").fetchone()
    return {"ok": True, "db_rows": n, "last_import": last[0] if last else None}
