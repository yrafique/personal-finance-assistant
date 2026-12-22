"""Statement files -> SQLite ledger.

* Every amount becomes integer cents once (engine.money.to_cents).
* Every row gets a deterministic id, a hash of (account, date, cents, description, n) with n counting identical
  rows, so importing the same files again inserts nothing and three identical coffees on one day stay three rows.
* A row no file produces any more (a file removed, a parser fixed) is hidden with ``is_stale = 1``, never deleted,
  so a correction attached to it survives. A run that finds no rows at all changes nothing.
* The owner's corrections are never overwritten.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import sys
import uuid
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from engine import config
from engine.ingest.flows import classify
from engine.ingest.parsers import SOURCES, Parsed, dedup_overlapping, period_of, recon_status
from engine.ledger.db import connect
from engine.ledger.settle import settle
from engine.money import to_cents

log = logging.getLogger(__name__)
CURRENCY = "CAD"  # every supported export is in Canadian dollars


class ImportRefused(RuntimeError):
    pass


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _cents(v: float | None) -> int | None:
    return None if v is None else to_cents(v)


def read_statements(root: Path) -> tuple[list[dict], list[dict], dict[str, int]]:
    """(transaction records, coverage records, credit limit per account) from every file under ``root``."""
    records, coverage, limits = [], [], {}
    for account_id, src in SOURCES.items():
        per_file = []
        folder = root / src.folder
        files = sorted(f for f in folder.glob("*") if f.suffix.lower() in src.extensions and f.name[0] not in ".~")
        for f in files:
            # shortcut: every file is parsed on every import, add a parse cache when PDFs make that slow
            try:
                p = src.parse(f)
            except Exception as e:  # one bad file must not hide the others; it is reported as failed
                log.warning("could not parse a file in %s: %s", src.folder, type(e).__name__)
                p = Parsed(note=f"parse error: {type(e).__name__}", failed=True)
            name = f.relative_to(root).as_posix()
            per_file.append([{**r, "source_ref": f"{name}#{r['n']}"} for r in p.rows])
            start, end = period_of(f, p)
            coverage.append(dict(
                account_id=account_id, file=name, period_start=start, period_end=end, recon_status=recon_status(p),
                rows=len(p.rows), parsed_debits_cents=_cents(p.debits), parsed_credits_cents=_cents(p.credits),
                expected_debits_cents=_cents(p.expected_debits), expected_credits_cents=_cents(p.expected_credits),
                opening_balance_cents=_cents(p.opening), closing_balance_cents=_cents(p.closing), note=p.note))
            if p.credit_limit is not None:
                limits[account_id] = to_cents(p.credit_limit)  # files are in date order: the latest one wins
        seen: Counter = Counter()
        for r in dedup_overlapping(per_file):
            cents = to_cents(r["amount"])
            key = (account_id, r["date"], cents, r["description"].upper())
            digest = hashlib.sha256("|".join(map(str, (*key, seen[key]))).encode()).hexdigest()[:24]
            seen[key] += 1
            records.append(dict(id=f"t_{digest}", account_id=account_id, posted_date=r["date"], amount_cents=cents,
                                currency=CURRENCY, description_raw=r["description"], source_ref=r["source_ref"],
                                flow=classify(r["description"], cents, src.type == "credit")))
    return records, coverage, limits


def _write(conn, batch_id: str, records: list[dict], coverage: list[dict], limits: dict[str, int]) -> Counter:
    stats: Counter = Counter(rows_in=len(records))
    existing = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM transactions WHERE source = 'statement'")}
    if existing and not records:
        raise ImportRefused(f"no statement rows found; refusing to hide {len(existing)} ledger rows")
    for account_id in {c["account_id"] for c in coverage}:
        s = SOURCES[account_id]
        conn.execute("INSERT INTO accounts(id, institution, name, type, currency, credit_limit_cents)"
                     " VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET credit_limit_cents ="
                     " COALESCE(excluded.credit_limit_cents, credit_limit_cents)",
                     (account_id, s.institution, s.name, s.type, CURRENCY, limits.get(account_id)))
    now = _now()
    for rec in records:
        rec = {**rec, "is_stale": 0}
        old = existing.pop(rec["id"], None)
        if old is None:
            conn.execute("INSERT INTO transactions(id, account_id, posted_date, amount_cents, currency,"
                         " description_raw, source_ref, flow, is_stale, import_batch_id) VALUES (:id, :account_id,"
                         " :posted_date, :amount_cents, :currency, :description_raw, :source_ref, :flow, :is_stale,"
                         " :batch)", {**rec, "batch": batch_id})
            stats["rows_new"] += 1
        elif any(old[k] != v for k, v in rec.items() if k != "flow"):  # settle() owns the flow from here on
            conn.execute("UPDATE transactions SET description_raw = :description_raw, source_ref = :source_ref,"
                         " is_stale = 0, updated_at = :now WHERE id = :id", {**rec, "now": now})
            stats["rows_updated"] += 1
    for old in existing.values():
        if not old["is_stale"]:
            conn.execute("UPDATE transactions SET is_stale = 1, updated_at = ? WHERE id = ?", (now, old["id"]))
            stats["rows_stale"] += 1
    conn.execute("DELETE FROM statement_coverage")
    for c in coverage:
        conn.execute(f"INSERT INTO statement_coverage({', '.join(c)}) VALUES ({', '.join(':' + k for k in c)})", c)
    settle(conn)
    return stats


def run_import(db_path: Path | None = None, statements_dir: Path | None = None) -> dict:
    """Import everything and return the batch summary. A failure is recorded on the batch and re-raised, and
    leaves the ledger as it was."""
    batch_id = f"b_{uuid.uuid4().hex[:12]}"
    with connect(db_path) as conn:
        conn.execute("INSERT INTO import_batches(id, started_at) VALUES (?, ?)", (batch_id, _now()))
        try:
            records, coverage, limits = read_statements(Path(statements_dir or config.statements_dir()))
            conn.execute("BEGIN IMMEDIATE")
            try:
                stats = _write(conn, batch_id, records, coverage, limits)
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise
        except BaseException as e:
            conn.execute("UPDATE import_batches SET finished_at = ?, status = 'error', error = ? WHERE id = ?",
                         (_now(), f"{type(e).__name__}: {e}", batch_id))
            raise
        conn.execute("UPDATE import_batches SET finished_at = ?, rows_in = ?, rows_new = ?, rows_updated = ?,"
                     " rows_stale = ?, status = 'ok' WHERE id = ?",
                     (_now(), stats["rows_in"], stats["rows_new"], stats["rows_updated"], stats["rows_stale"], batch_id))
    return {"rows_in": stats["rows_in"], "rows_new": stats["rows_new"], "rows_updated": stats["rows_updated"],
            "rows_stale": stats["rows_stale"], "files": dict(Counter(c["recon_status"] for c in coverage))}


def main() -> int:
    argparse.ArgumentParser(prog="python -m engine.ingest",
                            description="Import the statement files into the ledger.").parse_args()
    try:
        print(json.dumps(run_import(), indent=2))
    except ImportRefused as e:
        print(e, file=sys.stderr)
        return 1
    return 0
