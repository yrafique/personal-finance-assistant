"""SQLite ledger: connection, schema and the one writer for categorizations."""
from __future__ import annotations

import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from engine import config

SCHEMA = (Path(__file__).resolve().parent / "schema.sql").read_text()
FLOWS = ("spend", "income", "refund", "card_payment", "own_transfer", "investment_transfer",
         "retirement_withdrawal", "loan_proceeds")
METHODS = ("correction", "rule", "alias", "embedding", "local_llm", "claude", "manual")


@contextmanager
def connect(path: Path | str | None = None) -> Iterator[sqlite3.Connection]:
    """A read/write connection with the schema in place; the file is private to the user (0600)."""
    path = Path(path or config.db_path())
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30, isolation_level=None,  # autocommit; explicit BEGINs
                           check_same_thread=False)  # FastAPI may open and use it on different threads
    try:
        os.chmod(path, 0o600)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")  # the API reads while an import writes
        conn.executescript(SCHEMA)
        yield conn
    finally:
        conn.close()


def set_categorization(conn: sqlite3.Connection, txn_id: str, category: str | None, method: str,
                       confidence: float | None, model: str | None = None) -> None:
    """Record a categorization as the transaction's current one (triggers demote the previous one and update
    transactions.category unless the owner corrected it). Runs in the caller's transaction."""
    if method not in METHODS:
        raise ValueError(f"unknown method {method!r}")
    conn.execute("INSERT INTO categorizations(txn_id, category, method, confidence, model) VALUES (?, ?, ?, ?, ?)",
                 (txn_id, category, method, confidence, model))
