"""Paths and settings shared by the engine (all overridable by environment variables)."""
from __future__ import annotations

import os
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

API_HOST = "127.0.0.1"  # never bound to anything but loopback
API_PORT = int(os.environ.get("LEDGER_API_PORT", "8600"))


def db_path() -> Path:
    """LEDGER_DB, else <repo>/.ledger/ledger.db."""
    return Path(os.environ.get("LEDGER_DB") or ROOT / ".ledger" / "ledger.db").expanduser()


def statements_dir() -> Path:
    return Path(os.environ.get("LEDGER_STATEMENTS_DIR") or ROOT / "Statements").expanduser()


def today() -> date:
    """LEDGER_TODAY=YYYY-MM-DD pins "today" (tests, sample data); else the system date."""
    v = os.environ.get("LEDGER_TODAY", "").strip()
    return date.fromisoformat(v) if v else date.today()
