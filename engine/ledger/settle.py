"""The one place that decides which rows count and what kind of movement each one is.

It runs after every statement import, bank sync, loan change and flow correction, over the whole ledger, so the
answer never depends on which of them happened first.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date

from engine.ingest.flows import classify, pair_transfer_legs
from engine.ledger import loans

DUPLICATE_DAYS = 5   # a bank feed and a printed statement can date the same purchase a few days apart


def carry_correction(conn, old_id: str, new_id: str) -> None:
    """Move the owner's correction to the row that replaces the one it was made on."""
    moved = conn.execute("INSERT INTO corrections(txn_id, category, flow, note) SELECT ?, category, flow, note"
                         " FROM corrections WHERE txn_id = ? ON CONFLICT(txn_id) DO NOTHING", (new_id, old_id)).rowcount
    if moved > 0:
        conn.execute("INSERT INTO categorizations(txn_id, category, method, confidence)"
                     " SELECT txn_id, category, 'manual', 1.0 FROM corrections WHERE txn_id = ? AND category IS NOT NULL",
                     (new_id,))


def hide_duplicates(conn) -> int:
    """Hide each bank-feed row that repeats a statement row (or a row of an older link to the same account): same
    account, same amount, a few days apart, nearest first, each row used once. Statements win."""
    seen = defaultdict(list)
    for r in conn.execute("SELECT id, account_id, amount_cents, posted_date FROM transactions"
                          " WHERE source = 'statement' AND is_stale = 0"):
        seen[(r["account_id"], r["amount_cents"])].append((date.fromisoformat(r["posted_date"]).toordinal(), r["id"]))
    links = defaultdict(list)
    for r in conn.execute("SELECT t.*, substr(source_ref, 1, instr(source_ref, '#')) AS link FROM transactions t"
                          " WHERE source = 'bank' AND removed_at IS NULL ORDER BY created_at, id"):
        links[r["link"]].append(r)
    hidden = 0
    for rows in links.values():   # rows of one link are never each other's duplicates
        near = sorted((abs(day - date.fromisoformat(r["posted_date"]).toordinal()), r["id"], original)
                      for r in rows for day, original in seen[(r["account_id"], r["amount_cents"])])
        match, used = {}, set()
        for gap, tid, original in near:
            if gap <= DUPLICATE_DAYS and tid not in match and original not in used:
                match[tid] = original
                used.add(original)
        for r in rows:
            original = match.get(r["id"])
            if original:
                hidden += 1
                carry_correction(conn, r["id"], original)
            else:
                seen[(r["account_id"], r["amount_cents"])].append((date.fromisoformat(r["posted_date"]).toordinal(), r["id"]))
            if r["duplicate_of"] != original or r["is_stale"] != bool(original):
                conn.execute("UPDATE transactions SET duplicate_of = ?, is_stale = ? WHERE id = ?",
                             (original, bool(original), r["id"]))
    return hidden


def settle(conn) -> dict:
    """Hide duplicates, rebuild loan rows, then set every live row's flow and pair. Runs in the caller's
    transaction. The owner's flow corrections always win."""
    hidden = hide_duplicates(conn)
    paid = loans.rebuild(conn)            # {bank row: loan row}
    corrected = dict(conn.execute("SELECT txn_id, flow FROM corrections WHERE flow IS NOT NULL").fetchall())
    rows, before = [], {}
    for r in conn.execute("SELECT t.*, a.type AS account_type FROM transactions t JOIN accounts a ON a.id = t.account_id"
                          " WHERE t.is_stale = 0 ORDER BY t.id"):
        before[r["id"]] = r["flow"], r["pair_id"]
        flow = corrected.get(r["id"]) or ("own_transfer" if r["id"] in paid else r["flow"] if r["source"] == "loan" else
                                          classify(r["description_raw"], r["amount_cents"], r["account_type"] == "credit",
                                                   r["bank_category"]))
        rows.append({**dict(r), "flow": flow, "locked": r["id"] in corrected})
    pair = {**{a: b for a, b in paid.items()}, **{b: a for a, b in paid.items()}}
    institutions = dict(conn.execute("SELECT id, institution FROM accounts").fetchall())
    for a, b in pair_transfer_legs([r for r in rows if r["id"] not in pair], institutions):
        pair[a], pair[b] = b, a
    for r in rows:
        now = r["flow"], pair.get(r["id"])
        if now != before[r["id"]]:
            conn.execute("UPDATE transactions SET flow = ?, pair_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
                         " WHERE id = ?", (*now, r["id"]))
    return {"duplicates_hidden": hidden, "pairs": len(pair) // 2}
