"""Bank sync against a pretend Plaid (tests/fake_plaid.py). Nothing here opens a connection."""
import logging
import stat

import httpx
import pytest
from fastapi.testclient import TestClient

from engine.api.app import app
from engine.ingest.importer import run_import
from engine.ledger import connect, queries
from engine.plaid import client

from .fake_plaid import ACCESS, FIRST, FakePlaid, settings, txn

api = TestClient(app)
PICK = {"institution_id": "ins_0", "public_token": "public-sandbox-invented",
        "accounts": [{"mask": "0001", "subtype": "checking"}, {"mask": "0002", "subtype": "savings"}]}


@pytest.fixture
def plaid(ledger, monkeypatch):
    fake = FakePlaid()
    for k, v in settings().items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(client, "transport", httpx.MockTransport(fake))
    monkeypatch.setattr(client, "sleep", lambda s: None)
    return fake


def link(choice="scotia-chequing"):
    """Connect the bank, answer where its two accounts belong, sync."""
    assert api.post("/api/plaid/exchange", json=PICK).status_code == 200
    assert api.post("/api/plaid/sync", json={}).json()[0]["waiting"] == 2
    api.post("/api/plaid/accounts/acc_chequing", json={"choice": choice})
    api.post("/api/plaid/accounts/acc_savings", json={"choice": "new"})
    return api.post("/api/plaid/sync", json={}).json()[0]


def live(conn, where="1 = 1"):
    return [dict(r) for r in conn.execute(f"SELECT * FROM transactions WHERE is_stale = 0 AND {where} ORDER BY posted_date, id")]


def test_off_by_default(ledger):
    state = api.get("/api/plaid").json()
    assert not state["enabled"] and "PLAID_CLIENT_ID" in state["reason"]
    assert api.post("/api/plaid/link_token", json={}).status_code == 503


def test_feed_rows_that_a_statement_prints_count_once(plaid, ledger):
    before = {m["month"]: m for m in queries.months(ledger)}
    out = link()
    assert out["error"] is None and out["duplicates"] == len(plaid.batches[0]) - len(FIRST) > 5 and out["other_currency"] == 1
    after = {m["month"]: m for m in queries.months(ledger)}
    june, was = after["2026-06"], before["2026-06"]
    assert june["spend_cents"] == was["spend_cents"] and june["income_cents"] == was["income_cents"] + 112   # savings interest
    assert after["2026-07"]["spend_cents"] == 147500 + 950
    assert all(r["status"] != "break" for r in queries.reconciliation(ledger))


def test_order_of_import_and_sync_does_not_matter(plaid, ledger, statements):
    link()
    totals = queries.months(ledger)
    ledger.execute("UPDATE transactions SET is_stale = 1 WHERE source = 'statement' AND posted_date > '2026-06'")   # as if June came later
    run_import(statements_dir=statements)
    assert queries.months(ledger) == totals


def test_moves_between_own_accounts_are_paired_not_income(plaid, ledger):
    link()
    leg = live(ledger, "description_raw = 'TRANSFER FROM CHQ'")[0]
    other = ledger.execute("SELECT * FROM transactions WHERE id = ?", (leg["pair_id"],)).fetchone()
    assert (leg["flow"], other["flow"], other["account_id"], other["amount_cents"]) == ("own_transfer", "own_transfer",
                                                                                         "scotia-chequing", -30000)


def test_posted_row_replaces_the_pending_one_and_keeps_the_correction(plaid, ledger):
    link()
    pending = live(ledger, "is_pending = 1")[0]
    api.patch(f"/api/transactions/{pending['id']}", json={"category": "Dining Out", "note": "with a friend"})
    out = api.post("/api/plaid/sync", json={}).json()[0]
    assert (out["added"], out["removed"]) == (1, 1)
    coffee = live(ledger, "description_raw LIKE '%SECOND CUP%' AND posted_date > '2026-07'")
    assert [(c["amount_cents"], c["is_pending"], c["category"]) for c in coffee] == [(-1140, 0, "Dining Out")]
    assert api.post("/api/plaid/sync", json={}).json()[0]["added"] == 0


def test_bank_balance_is_checked_against_the_ledger(plaid, ledger):
    statement = next(a for a in queries.accounts(ledger) if a["id"] == "scotia-chequing")["balance_cents"]
    plaid.balances["acc_chequing"] = (statement - 147500 - 4000) / 100   # the bank knows of 40.00 the feed has not sent
    link()
    a = next(a for a in queries.accounts(ledger) if a["id"] == "scotia-chequing")
    assert (a["balance_source"], a["balance_cents"], a["unsynced_cents"]) == ("bank", statement - 151500, -4000)


def test_a_read_that_breaks_halfway_changes_nothing(plaid, ledger):
    plaid.page, before = 3, len(live(ledger))
    api.post("/api/plaid/exchange", json=PICK)
    api.post("/api/plaid/sync", json={})
    for a in ("acc_chequing", "acc_savings"):
        api.post(f"/api/plaid/accounts/{a}", json={"choice": "new"})
    answer = plaid._sync

    def second_page_fails(body):
        if body.get("cursor"):
            raise httpx.ConnectError("cable pulled")
        return answer(body)
    plaid._sync = second_page_fails
    assert "NETWORK_ERROR" in api.post("/api/plaid/sync", json={}).json()[0]["error"]
    assert len(live(ledger)) == before and ledger.execute("SELECT cursor FROM plaid_items").fetchone()[0] is None
    plaid._sync = answer
    assert api.post("/api/plaid/sync", json={}).json()[0]["error"] is None and len(live(ledger)) > before


def test_data_changing_during_a_read_starts_it_again(plaid, ledger):
    link()
    plaid.fail["/transactions/sync"] = ["TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"]
    out = api.post("/api/plaid/sync", json={}).json()[0]
    cursors = [b.get("cursor") for p, b in plaid.calls if p == "/transactions/sync"]
    assert out["error"] is None and cursors[-1] == cursors[-2]


def test_passing_errors_are_retried_and_expired_logins_are_not(plaid, ledger):
    link()
    plaid.fail["/accounts/get"] = ["INSTITUTION_DOWN", "INSTITUTION_DOWN"]
    assert api.post("/api/plaid/sync", json={}).json()[0]["error"] is None
    plaid.fail["/accounts/get"] = ["ITEM_LOGIN_REQUIRED"]
    n = len(plaid.calls)
    assert api.post("/api/plaid/sync", json={}).json()[0]["error"] and len(plaid.calls) == n + 1
    item = api.get("/api/plaid").json()["items"][0]
    assert item["status"] == "login_required"
    api.post("/api/plaid/link_token", json={"item_id": item["item_id"]})
    body = plaid.calls[-1][1]
    assert body["access_token"] == ACCESS and "products" not in body
    api.post("/api/plaid/sync", json={})
    assert api.get("/api/plaid").json()["items"][0]["status"] == "ok"


def test_same_bank_is_not_linked_twice(plaid, ledger):
    link()
    n = sum(p == "/item/public_token/exchange" for p, _ in plaid.calls)
    assert api.post("/api/plaid/exchange", json=PICK).status_code == 409
    assert sum(p == "/item/public_token/exchange" for p, _ in plaid.calls) == n


def test_disconnect_ends_it_at_plaid_and_keeps_the_rows(plaid, ledger):
    link()
    rows = len(live(ledger))
    assert api.delete("/api/plaid/items/item_1").status_code == 200
    assert plaid.calls[-1][0] == "/item/remove" and not client.tokens() and not api.get("/api/plaid").json()["items"]
    assert len(live(ledger)) == rows


def test_linking_again_after_a_disconnect_does_not_double_anything(plaid, ledger):
    link()
    totals = queries.months(ledger)
    api.delete("/api/plaid/items/item_1")
    plaid.batches = [[{**t, "transaction_id": "again_" + t["transaction_id"]} for t in plaid.batches[0]]]
    api.post("/api/plaid/exchange", json=PICK)
    ledger.execute("UPDATE plaid_items SET item_id = 'item_1'")
    api.post("/api/plaid/sync", json={})
    savings = ledger.execute("SELECT id FROM accounts WHERE id LIKE 'bank-%'").fetchone()[0]
    for a, choice in (("acc_chequing", "scotia-chequing"), ("acc_savings", savings)):
        assert api.post(f"/api/plaid/accounts/{a}", json={"choice": choice}).status_code == 200
    ledger.execute("UPDATE transactions SET source_ref = replace(source_ref, 'plaid:item_1#', 'plaid:item_0#')")   # the old link's id
    api.post("/api/plaid/sync", json={})
    assert queries.months(ledger) == totals


def test_secrets_stay_out_of_answers_logs_and_the_database(plaid, ledger, caplog, tmp_path):
    caplog.set_level(logging.DEBUG)
    link()
    plaid.fail["/accounts/get"] = ["ITEM_LOCKED"]
    said = [api.post("/api/plaid/sync", json={}).text, api.get("/api/plaid").text, caplog.text]
    with connect() as conn:
        said.append("\n".join(conn.iterdump()))
    said.append(client.token_file().read_bytes().decode("latin-1"))
    for secret in (ACCESS, "invented-secret", "invented-id", "public-sandbox-invented"):
        assert not any(secret in s for s in said)
    assert stat.S_IMODE(client.token_file().stat().st_mode) == 0o600


def test_another_token_key_is_refused_not_overwritten(plaid, ledger, monkeypatch):
    link()
    before = client.token_file().read_bytes()
    monkeypatch.setenv("PLAID_TOKEN_KEY", settings()["PLAID_TOKEN_KEY"])
    assert "PLAID_TOKEN_KEY" in api.post("/api/plaid/sync", json={}).json()[0]["error"]
    assert client.token_file().read_bytes() == before


def test_sandbox_and_production_are_never_mixed(plaid, ledger, monkeypatch):
    link()
    monkeypatch.setenv("PLAID_ENV", "production")
    n = len(plaid.calls)
    assert "sandbox" in api.post("/api/plaid/sync", json={}).json()[0]["error"] and len(plaid.calls) == n


def test_plaid_sign_is_turned_round(plaid, ledger):
    plaid.batches = [[txn("out", "acc_savings", "2026-07-01", 12.34, "SHOP"), txn("in", "acc_savings", "2026-07-01", -5, "INTEREST PAID")]]
    link()
    assert [r["amount_cents"] for r in live(ledger, "source = 'bank' ORDER BY amount_cents --")] == [-1234, 500]
