"""A pretend Plaid with invented transactions, so bank sync can be tested and tried without keys or a network.

    python -m tests.fake_plaid      # the engine, with every Plaid call answered by this file
"""
from __future__ import annotations

import json
import os
from datetime import timedelta

import httpx
from cryptography.fernet import Fernet

from engine import sample
from engine.plaid import client

BANK = {"institution_id": "ins_0", "name": "Scotiabank"}
ACCESS = "access-sandbox-invented"
CHEQUING, SAVINGS = "acc_chequing", "acc_savings"


def txn(tid, account, day, amount, text, *, pending=False, replaces=None, category=None, currency="CAD"):
    """``amount`` in dollars with Plaid's sign: positive is money out."""
    return {"transaction_id": tid, "account_id": account, "date": str(day), "amount": amount, "original_description": text,
            "name": text, "merchant_name": None, "pending": pending, "pending_transaction_id": replaces,
            "iso_currency_code": currency, "personal_finance_category": {"detailed": category} if category else None}


def june_again() -> list[dict]:
    """The second half of June's chequing statement as a feed would send it: other wording, dated a day later."""
    return [txn(f"june_{i}", CHEQUING, day + timedelta(1), -cents / 100, text.replace("|", " ").upper())
            for i, (day, text, cents) in enumerate(sample.build()["chequing"]) if str(day) >= "2026-06-15"]


FIRST = [
    txn("s_1", SAVINGS, "2026-06-16", -300, "TRANSFER FROM CHQ"),
    txn("s_2", SAVINGS, "2026-06-30", -1.12, "INTEREST PAID"),
    txn("n_1", CHEQUING, "2026-07-01", 1475, "BILL PAYMENT MAPLE COURT PROPERTY MANAGEMENT"),
    txn("n_2", CHEQUING, "2026-07-02", 9.5, "POS PURCHASE SECOND CUP 00931", pending=True),
    txn("n_3", CHEQUING, "2026-07-02", 20, "POS PURCHASE BORDER KIOSK", currency="USD"),
]
SECOND = [txn("n_4", CHEQUING, "2026-07-02", 11.4, "POS PURCHASE SECOND CUP 00931", replaces="n_2")]   # posted with a tip


class FakePlaid:
    def __init__(self):
        self.batches = [june_again() + FIRST, SECOND]
        self.balances = {CHEQUING: None, SAVINGS: 301.12}
        self.calls: list[tuple[str, dict]] = []
        self.fail: dict[str, list[str]] = {}      # path -> error codes to answer with, in order
        self.page = 7

    def _sync(self, body: dict) -> dict:
        """Cursor ``b.o``: batch b, offset o. A batch is only offered to a sync that starts after the one before it."""
        batch, offset = map(int, (body.get("cursor") or "0.0").split("."))
        rows = self.batches[batch] if batch < len(self.batches) else []
        more = offset + self.page < len(rows)
        removed = [{"transaction_id": r["pending_transaction_id"]} for r in rows if r["pending_transaction_id"]]
        return {"added": rows[offset:offset + self.page], "modified": [], "removed": [] if more else removed, "has_more": more,
                "next_cursor": f"{batch}.{offset + self.page}" if more else f"{min(batch + 1, len(self.batches))}.0",
                "transactions_update_status": "HISTORICAL_UPDATE_COMPLETE"}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, body = request.url.path, json.loads(request.content)
        self.calls.append((path, body))
        if self.fail.get(path):
            code = self.fail[path].pop(0)
            return httpx.Response(400, json={"error_code": code, "error_type": "ITEM_ERROR", "error_message": code, "request_id": "r"})
        account = {"type": "depository", "balances": {"iso_currency_code": "CAD"}}
        answers = {
            "/link/token/create": lambda: {"link_token": "link-sandbox-invented"},
            "/item/public_token/exchange": lambda: {"access_token": ACCESS, "item_id": "item_1"},
            "/institutions/get_by_id": lambda: {"institution": BANK},
            "/accounts/get": lambda: {"accounts": [
                {**account, "account_id": CHEQUING, "name": "Chequing", "mask": "0001", "subtype": "checking",
                 "balances": {"current": self.balances[CHEQUING]}},
                {**account, "account_id": SAVINGS, "name": "Savings", "mask": "0002", "subtype": "savings",
                 "balances": {"current": self.balances[SAVINGS]}}]},
            "/transactions/sync": lambda: self._sync(body),
            "/item/get": lambda: {"item": {}, "status": {"transactions": {"last_successful_update": "2026-07-02T09:00:00Z"}}},
            "/item/remove": lambda: {},
        }
        return httpx.Response(200, json={**answers[path](), "request_id": "r"})


def settings() -> dict[str, str]:
    return {"PLAID_CLIENT_ID": "invented-id", "PLAID_SECRET": "invented-secret", "PLAID_ENV": "sandbox",
            "PLAID_TOKEN_KEY": Fernet.generate_key().decode()}


if __name__ == "__main__":
    import runpy

    from engine.ledger import connect, queries

    fake = FakePlaid()
    with connect() as conn:   # the pretend bank agrees with the statements, plus July's rent
        fake.balances[CHEQUING] = next(a["balance_cents"] for a in queries.accounts(conn) if a["id"] == "scotia-chequing") / 100 - 1475
    os.environ.update(settings())
    client.transport = httpx.MockTransport(fake)
    runpy.run_module("engine.api", run_name="__main__")
