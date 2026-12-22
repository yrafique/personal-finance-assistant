"""Linking banks and syncing their transactions into the ledger.

The bank feed never replaces statements. A feed row that a statement also prints is hidden as its duplicate
(engine/ledger/settle.py), so importing statements after a sync, or the other way round, gives the same totals.

This app runs on your own machine, where Plaid's webhooks cannot reach it, so it syncs when you ask it to.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
from datetime import UTC, datetime

from engine.ingest.flows import classify
from engine.ingest.importer import CURRENCY
from engine.intel import categorize
from engine.intel.merchants import squash
from engine.ledger.settle import carry_correction, settle
from engine.money import to_cents

from . import client
from .client import PlaidError, call

log = logging.getLogger(__name__)
_one_at_a_time = threading.Lock()
TYPES = ("depository", "credit")
LOGIN_CODES = {"ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "PENDING_DISCONNECT", "INVALID_CREDENTIALS", "ITEM_LOCKED"}
CHANGED_WHILE_READING = "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"
GONE = {"ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"}


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _item(conn, item_id: str):
    item = conn.execute("SELECT * FROM plaid_items WHERE item_id = ?", (item_id,)).fetchone()
    if not item:
        raise PlaidError("No such bank connection", "NOT_FOUND", 404)
    return item


def status(conn) -> dict:
    reason, items = client.why_off(), []
    for i in conn.execute("SELECT * FROM plaid_items ORDER BY created_at, item_id"):
        accounts = [dict(a) for a in conn.execute(
            "SELECT p.account_id AS id, p.name, p.mask, p.type, p.subtype, p.ignored, a.name AS mapped_to FROM plaid_accounts p"
            " LEFT JOIN accounts a ON a.id = p.ledger_account_id WHERE p.item_id = ? ORDER BY p.type, p.name", (i["item_id"],))]
        items.append({**{k: i[k] for k in ("item_id", "environment", "institution", "status", "error", "history", "last_synced_at")},
                      "accounts": accounts})
    return {"enabled": reason is None, "reason": reason, "environment": client.environment(), "items": items}


# --- linking ------------------------------------------------------------------------------------
def link_token(conn, item_id: str | None = None) -> str:
    """A token that opens Plaid Link: for a new bank, or (with ``item_id``) to sign in to a linked one again."""
    body = {"client_name": "Personal Finance Assistant", "language": "en", "country_codes": client.COUNTRIES,
            "user": {"client_user_id": "owner"}}
    if redirect := os.environ.get("PLAID_REDIRECT_URI"):
        body["redirect_uri"] = redirect
    if item_id:
        _item(conn, item_id)
        body["access_token"] = _token(item_id)
    else:
        body.update(products=["transactions"], transactions={"days_requested": client.DAYS_OF_HISTORY})
    return call("/link/token/create", body)["link_token"]


def _token(item_id: str) -> str:
    token = client.tokens().get(item_id)
    if not token:
        raise PlaidError("This bank has to be connected again", "NO_TOKEN", 409)
    return token


def exchange(conn, public_token: str, institution_id: str | None, accounts: list[dict]) -> str:
    """Finish linking a bank. Refuses a bank account that is already linked: Plaid would bill it, and send every
    transaction, twice."""
    already = {(r["mask"], r["subtype"]) for r in conn.execute(
        "SELECT p.mask, p.subtype FROM plaid_accounts p JOIN plaid_items i USING (item_id)"
        " WHERE i.institution_id = ? AND i.environment = ?", (institution_id, client.environment()))}
    if any((a.get("mask"), a.get("subtype")) in already for a in accounts):
        raise PlaidError("This bank is already connected. Use Reconnect if its sign-in expired.", "DUPLICATE", 409)
    data = call("/item/public_token/exchange", {"public_token": public_token}, retry=False)
    item_id = data["item_id"]
    client.save_token(item_id, data["access_token"])
    name = "Bank"
    if institution_id:
        try:
            name = call("/institutions/get_by_id", {"institution_id": institution_id,
                                                    "country_codes": client.COUNTRIES})["institution"]["name"]
        except (PlaidError, KeyError):
            log.warning("could not read the institution's name")
    conn.execute("INSERT INTO plaid_items(item_id, environment, institution_id, institution, created_at) VALUES (?, ?, ?, ?, ?)",
                 (item_id, client.environment(), institution_id, name, _now()))
    return item_id


def _refresh_accounts(conn, item, accounts: list[dict]) -> None:
    """Record the item's accounts and the bank's balances. An account that cannot be anything already in the ledger gets a
    ledger account of its own; when it might be one the owner chooses (``choose_account``), and nothing is synced till then."""
    for a in accounts:
        conn.execute("INSERT INTO plaid_accounts(account_id, item_id, name, mask, type, subtype, ignored) VALUES (?, ?, ?, ?, ?, ?, ?)"
                     " ON CONFLICT(account_id) DO UPDATE SET name = excluded.name, mask = excluded.mask",
                     (a["account_id"], item["item_id"], a.get("name") or "Account", a.get("mask"), a["type"], a.get("subtype"),
                      a["type"] not in TYPES))
        if a["type"] in TYPES and not candidates(conn, item, a["type"]):
            _map(conn, item, a["account_id"], None)


def candidates(conn, item, kind: str) -> list[dict]:
    """Ledger accounts of the same bank and type that no live connection feeds yet."""
    bank = squash(item["institution"])
    return [dict(r) for r in conn.execute(
        "SELECT id, name, institution FROM accounts WHERE type = ? AND id NOT IN (SELECT ledger_account_id FROM plaid_accounts"
        " WHERE ledger_account_id IS NOT NULL)", (kind,)) if squash(r["institution"]) in bank or bank in squash(r["institution"])]


def _map(conn, item, account_id: str, ledger_account_id: str | None) -> None:
    p = conn.execute("SELECT * FROM plaid_accounts WHERE account_id = ? AND item_id = ? AND ledger_account_id IS NULL"
                     " AND ignored = 0", (account_id, item["item_id"])).fetchone()
    if not p:
        return
    if ledger_account_id is None:
        ledger_account_id = "bank-" + hashlib.sha256(account_id.encode()).hexdigest()[:10]
        conn.execute("INSERT INTO accounts(id, institution, name, type, currency) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
                     (ledger_account_id, item["institution"], f"{item['institution']} {p['name']}", p["type"], CURRENCY))
    conn.execute("UPDATE plaid_accounts SET ledger_account_id = ? WHERE account_id = ?", (ledger_account_id, account_id))


def choose_account(conn, account_id: str, choice: str) -> None:
    """The owner's answer for one bank account: a ledger account id, ``new`` or ``ignore``. It is final until the bank is
    disconnected, because rows already read cannot be read again."""
    p = conn.execute("SELECT * FROM plaid_accounts WHERE account_id = ?", (account_id,)).fetchone()
    if not p or p["ledger_account_id"] or p["ignored"]:
        raise PlaidError("That account is not waiting for a choice", "NOT_WAITING", 409)
    item = _item(conn, p["item_id"])
    if choice == "ignore":
        conn.execute("UPDATE plaid_accounts SET ignored = 1 WHERE account_id = ?", (account_id,))
    elif choice == "new":
        _map(conn, item, account_id, None)
    elif choice in {c["id"] for c in candidates(conn, item, p["type"])}:
        _map(conn, item, account_id, choice)
    else:
        raise PlaidError("Choose one of the offered accounts", "BAD_CHOICE", 422)


# --- syncing ------------------------------------------------------------------------------------
def _pages(token: str, cursor: str | None) -> tuple[dict, dict]:
    """Every update since ``cursor``, held in memory until the last page has arrived. If the bank's data changes halfway,
    the whole read starts again from the same cursor."""
    for _ in range(3):
        got, at, more, page = {"added": [], "modified": [], "removed": []}, cursor, True, {}
        try:
            while more:
                page = call("/transactions/sync", {"access_token": token, "count": 500, **({"cursor": at} if at else {}),
                                                   "options": {"include_original_description": True}})
                for k in got:
                    got[k] += page.get(k) or []
                at, more = page["next_cursor"], page["has_more"]
            return got, page
        except PlaidError as e:
            if e.code != CHANGED_WHILE_READING:
                raise
    raise PlaidError("The bank's data kept changing during the sync. Try again in a few minutes.", CHANGED_WHILE_READING)


def _id(transaction_id: str) -> str:
    return "p_" + hashlib.sha256(transaction_id.encode()).hexdigest()[:24]


def _store(conn, item, got: dict) -> dict:
    accounts = {r["account_id"]: r for r in conn.execute(
        "SELECT p.*, a.type AS ledger_type FROM plaid_accounts p LEFT JOIN accounts a ON a.id = p.ledger_account_id"
        " WHERE p.item_id = ?", (item["item_id"],))}
    n = {"added": 0, "modified": 0, "removed": 0, "other_currency": 0}
    for kind in ("added", "modified"):
        for t in got[kind]:
            to = accounts.get(t["account_id"])
            if not to or not to["ledger_account_id"]:
                continue
            if (t.get("iso_currency_code") or t.get("unofficial_currency_code") or CURRENCY) != CURRENCY:
                n["other_currency"] += 1   # shortcut: one currency per ledger, add conversion to support more
                continue
            text = " ".join((t.get("original_description") or t.get("merchant_name") or t.get("name") or "Bank transaction").split())
            cents = -to_cents(t["amount"])   # Plaid: positive is money out. The ledger: negative is.
            category = (t.get("personal_finance_category") or {}).get("detailed")
            conn.execute(
                "INSERT INTO transactions(id, account_id, posted_date, amount_cents, currency, description_raw, flow, source,"
                " source_ref, bank_category, is_pending) VALUES (?, ?, ?, ?, ?, ?, ?, 'bank', ?, ?, ?)"
                " ON CONFLICT(id) DO UPDATE SET posted_date = excluded.posted_date, amount_cents = excluded.amount_cents,"
                " description_raw = excluded.description_raw, bank_category = excluded.bank_category,"
                " is_pending = excluded.is_pending, updated_at = excluded.created_at",
                (_id(t["transaction_id"]), to["ledger_account_id"], t["date"], cents, CURRENCY, text,
                 classify(text, cents, to["ledger_type"] == "credit", category),
                 f"plaid:{item['item_id']}#{t['transaction_id']}", category, bool(t.get("pending"))))
            n[kind] += 1
            if t.get("pending_transaction_id"):   # the posted row takes over what the owner said about the pending one
                carry_correction(conn, _id(t["pending_transaction_id"]), _id(t["transaction_id"]))
                got["removed"].append({"transaction_id": t["pending_transaction_id"]})
    for t in got["removed"]:
        n["removed"] += conn.execute("UPDATE transactions SET removed_at = ?, is_stale = 1 WHERE id = ? AND removed_at IS NULL",
                                     (_now(), _id(t["transaction_id"]))).rowcount
    return n


def _balances(conn, item, accounts: list[dict], as_of: str) -> None:
    for a in accounts:
        cents = (a.get("balances") or {}).get("current")
        if cents is not None:
            conn.execute("INSERT INTO bank_balances(account_id, balance_cents, fetched_at, as_of) SELECT ledger_account_id, ?, ?, ?"
                         " FROM plaid_accounts WHERE account_id = ? AND ledger_account_id IS NOT NULL ON CONFLICT(account_id) DO"
                         " UPDATE SET balance_cents = excluded.balance_cents, fetched_at = excluded.fetched_at, as_of = excluded.as_of",
                         (to_cents(cents), _now(), as_of, a["account_id"]))


def _sync_item(conn, item) -> dict:
    out = {"item_id": item["item_id"], "institution": item["institution"], "added": 0, "modified": 0, "removed": 0,
           "duplicates": 0, "other_currency": 0, "waiting": 0, "error": None}
    try:
        if item["environment"] != client.environment():
            raise PlaidError(f"Connected in {item['environment']}, but PLAID_ENV is {client.environment()}", "OTHER_ENVIRONMENT")
        token = _token(item["item_id"])
        accounts = call("/accounts/get", {"access_token": token})["accounts"]
        _refresh_accounts(conn, item, accounts)
        out["waiting"] = conn.execute("SELECT COUNT(*) FROM plaid_accounts WHERE item_id = ? AND ledger_account_id IS NULL"
                                      " AND ignored = 0", (item["item_id"],)).fetchone()[0]
        if out["waiting"]:
            return out   # reading now would move the cursor past rows that have nowhere to go
        got, page = _pages(token, item["cursor"])
        detail = call("/item/get", {"access_token": token})
        seen = ((detail.get("status") or {}).get("transactions") or {}).get("last_successful_update") or _now()
        conn.execute("BEGIN IMMEDIATE")   # rows and cursor together, or neither
        try:
            out.update(_store(conn, item, got))
            _balances(conn, item, accounts, seen[:10])
            settle(conn)
            out["duplicates"] = conn.execute("SELECT COUNT(*) FROM transactions WHERE duplicate_of IS NOT NULL AND source_ref LIKE ?",
                                             (f"plaid:{item['item_id']}#%",)).fetchone()[0]
            conn.execute("UPDATE plaid_items SET cursor = ?, status = 'ok', error = NULL, history = ?, data_as_of = ?,"
                         " last_synced_at = ? WHERE item_id = ?",
                         (page["next_cursor"], page.get("transactions_update_status"), seen, _now(), item["item_id"]))
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
    except PlaidError as e:
        out["error"] = str(e)
        state = "login_required" if e.code in LOGIN_CODES | GONE | {"NO_TOKEN"} else "error"
        if e.code in GONE:
            client.save_token(item["item_id"], None)
            out["error"] = "The bank ended this connection. Disconnect it, then connect the bank again."
            state = "error"
        conn.execute("UPDATE plaid_items SET status = ?, error = ? WHERE item_id = ?", (state, out["error"], item["item_id"]))
    return out


def sync(conn, item_id: str | None = None) -> list[dict]:
    """Bring one bank, or all of them, up to date. One bank's trouble never stops the others."""
    with _one_at_a_time:
        items = [_item(conn, item_id)] if item_id else \
            conn.execute("SELECT * FROM plaid_items ORDER BY created_at, item_id").fetchall()
        out = [_sync_item(conn, i) for i in items]
        categorize.run(conn, use_local=False, use_claude=False)   # rules only: quick, and nothing leaves the machine
    log.info("sync: %s", json.dumps([{k: v for k, v in o.items() if isinstance(v, int)} for o in out]))
    return out


def disconnect(conn, item_id: str) -> None:
    """End the connection at Plaid and forget its token. Rows already in the ledger stay."""
    _item(conn, item_id)
    token = client.tokens().get(item_id)
    if token:
        try:
            call("/item/remove", {"access_token": token})
        except PlaidError as e:
            if e.code not in GONE:
                raise
    client.save_token(item_id, None)
    conn.execute("DELETE FROM plaid_items WHERE item_id = ?", (item_id,))
