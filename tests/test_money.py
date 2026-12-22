"""Money that must not be counted twice, and the screens built on it."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from engine import sample
from engine.api.app import app
from engine.ingest.flows import pair_transfer_legs
from engine.intel import categorize
from engine.intel.merchants import match_builtin, normalize_merchant
from engine.intel.recurring import next_date
from engine.ledger import loans, moneyflow, queries

api = TestClient(app)
HALF_YEAR = {"from": "2026-01", "to": "2026-06"}


def row(i, account, day, cents, text, flow, **extra):
    return {"id": i, "account_id": account, "posted_date": f"2026-02-{day:02d}", "amount_cents": cents, "description_raw": text,
            "flow": flow, **extra}


# ------------------------------------------------------------------------------------ pairing
def test_a_card_payment_pairs_with_the_payment_that_names_the_card_not_a_closer_etransfer():
    rows = [row("near", "chq", 3, -9000, "INTERAC E-TRANSFER", "own_transfer"),
            row("card", "amex", 4, 9000, "PAYMENT RECEIVED - THANK YOU", "card_payment"),
            row("named", "chq", 6, -9000, "BILL PAYMENT AMEX", "card_payment")]
    assert pair_transfer_legs(rows, {"amex": "American Express", "chq": "Scotiabank"}) == [("named", "card")]


def test_two_cards_paid_the_same_amount_keep_their_own_payment():
    rows = [row("a", "chq", 5, -7500, "BILL PAYMENT ROYAL BANK VISA", "card_payment"),
            row("b", "chq", 5, -7500, "BILL PAYMENT MBNA", "card_payment"),
            row("x", "mbna", 5, 7500, "PAYMENT", "card_payment"), row("y", "rbc", 6, 7500, "PAYMENT", "card_payment")]
    assert sorted(pair_transfer_legs(rows, {"mbna": "MBNA", "rbc": "RBC"})) == [("a", "y"), ("b", "x")]


def test_etransfer_between_own_banks_is_a_move_and_one_to_a_friend_is_spending():
    rows = [row("out", "one", 5, -20000, "E-TRANSFER SENT", "spend"), row("in", "two", 6, 20000, "INTERAC E-TRANSFER", "income"),
            row("friend", "one", 5, -3000, "E-TRANSFER SENT", "spend")]
    pair_transfer_legs(rows)
    assert [r["flow"] for r in rows] == ["own_transfer", "own_transfer", "spend"]


def test_the_owners_flow_is_never_changed_by_pairing():
    rows = [row("out", "one", 5, -500, "TRANSFER TO SAVINGS", "own_transfer"), row("in", "two", 5, 500, "DEPOSIT", "income", locked=True)]
    assert pair_transfer_legs(rows) == [] and rows[1]["flow"] == "income"


def test_correcting_one_half_frees_the_other(ledger):
    half = ledger.execute("SELECT * FROM transactions WHERE flow = 'card_payment' AND amount_cents < 0").fetchone()
    queries.correct_transaction(ledger, half["id"], None, "spend", None)
    now = {r["id"]: r for r in ledger.execute("SELECT * FROM transactions WHERE id IN (?, ?)", (half["id"], half["pair_id"]))}
    assert now[half["id"]]["flow"] == "spend" and [r["pair_id"] for r in now.values()] == [None, None]


# ------------------------------------------------------------------------------------ categories
@pytest.mark.parametrize("text, category", [
    ("CORNER GROCER TORONTO ON (Apple Pay)", "Groceries"),     # the wallet is not the merchant
    ("PRESTOWN BARBER SHOP", "Personal Care"),                  # not the PRESTO fare card
    ("PRESTO FARE/ABC123", "Transit"),
    ("INTERACABMFEE", "Bank Fees"),
])
def test_rules_read_the_merchant_and_nothing_else(text, category):
    assert match_builtin(text, -500).category == category
    assert "APPLE" not in normalize_merchant(text)


def test_refund_takes_the_category_of_what_it_gives_back(ledger):
    bought = ledger.execute("SELECT * FROM transactions WHERE description_raw LIKE 'RONA%'").fetchone()
    ledger.execute("INSERT INTO transactions(id, account_id, posted_date, amount_cents, description_raw, flow, source_ref)"
                   " VALUES ('back', ?, date(?, '+9 days'), ?, 'CREDIT ADJUSTMENT', 'refund', 'x#1')",
                   (bought["account_id"], bought["posted_date"], -bought["amount_cents"]))
    categorize.run(ledger)
    assert queries.get_transaction(ledger, "back")["category"] == "Home"


def test_etransfer_to_a_person_is_named_and_left_for_review(ledger):
    waiting = [i for i in queries.review_queue(ledger)["items"] if i["category"] == "Transfers to people"]
    assert len(waiting) == 6 and all(i["flow"] == "spend" for i in waiting)


# ------------------------------------------------------------------------------------ loans
@pytest.fixture
def loan(ledger):
    r = api.post("/api/loans", json={**sample.LOAN, "opened_on": str(sample.LOAN["opened_on"])})
    assert r.status_code == 201
    return r.json()


def test_only_the_purchase_and_the_interest_of_a_loan_are_spending(ledger, statements):
    before = {m["month"]: m["spend_cents"] for m in queries.months(ledger)}
    lid = api.post("/api/loans", json={**sample.LOAN, "opened_on": str(sample.LOAN["opened_on"])}).json()["id"]
    after = {m["month"]: m["spend_cents"] for m in queries.months(ledger)}
    assert after["2026-01"] - before["2026-01"] == sample.LOAN["opening_cents"]
    balance = sample.LOAN["opening_cents"]
    for m in range(2, 7):   # each payment stops being spending, its interest stays
        interest = round(balance * sample.LOAN["apr"] / 1200)
        assert after[f"2026-0{m}"] - before[f"2026-0{m}"] == interest - sample.LOAN["payment_cents"]
        balance += interest - sample.LOAN["payment_cents"]
    shown = api.get("/api/loans").json()[0]
    assert (shown["balance_cents"], shown["payments_made"]) == (balance, 5)
    assert shown["opening_cents"] - shown["principal_paid_cents"] == balance
    assert next(a for a in queries.accounts(ledger) if a["id"] == lid)["balance_cents"] == balance
    assert api.delete(f"/api/loans/{lid}").status_code == 200
    assert {m["month"]: m["spend_cents"] for m in queries.months(ledger)} == before


def test_loan_schedule_ends_at_zero_and_a_hopeless_one_says_so():
    plan = loans.schedule(100000, 12, 20000, date(2026, 1, 31))
    assert plan[-1]["balance_cents"] == 0 and plan[0]["date"] == "2026-02-28"
    assert sum(p["payment_cents"] for p in plan) == 100000 + sum(p["interest_cents"] for p in plan)
    assert loans.schedule(100000, 12, 1000, date(2026, 1, 31)) is None


def test_cash_loan_is_neither_income_nor_spending(ledger):
    before = queries.months(ledger)[0]
    api.post("/api/loans", json={"name": "Cash loan", "opened_on": "2026-01-05", "opening_cents": 50000, "apr": 5, "payment_cents": 5000,
                                 "match_text": "NEVER MATCHES"})
    assert queries.months(ledger)[0] == {**before, "transaction_count": before["transaction_count"] + 1}


@pytest.mark.parametrize("change", [{"opening_cents": 0}, {"apr": -1}, {"match_text": "ab"}, {"purchase_category": "Income"}])
def test_bad_loans_are_refused(ledger, change):
    assert api.post("/api/loans", json={**sample.LOAN, "opened_on": "2026-01-20", **change}).status_code == 422


# ------------------------------------------------------------------------------------ money flow
def test_every_row_sits_on_one_link_and_the_links_match_the_totals(ledger, loan):
    graph = api.get("/api/flows", params=HALF_YEAR).json()
    kind = {n["id"]: n["kind"] for n in graph["nodes"]}
    total = {"in": 0, "out": 0}
    for link in graph["links"]:
        if kind[link["target"]] == "category":
            total["out"] += link["cents"]
        if link["source"].startswith("income:Refunds"):
            total["out"] -= link["cents"]
        if link["source"] in ("income:Payroll", "income:Other income"):
            total["in"] += link["cents"]
        behind = api.get("/api/flows/transactions", params={**HALF_YEAR, "source": link["source"], "target": link["target"]}).json()
        assert abs(sum(t["amount_cents"] for t in behind)) == link["cents"] and len(behind) == link["count"]
    months = queries.months(ledger)
    assert total == {"in": sum(m["income_cents"] for m in months), "out": sum(m["spend_cents"] for m in months)}
    pairs = ledger.execute("SELECT COUNT(*) FROM transactions WHERE is_stale = 0 AND pair_id IS NOT NULL").fetchone()[0] // 2
    rows = ledger.execute("SELECT COUNT(*) FROM transactions WHERE is_stale = 0").fetchone()[0]
    assert sum(link["count"] for link in graph["links"]) == rows - pairs


def test_a_transfer_cut_by_the_range_is_shown_as_on_its_way(ledger):
    ledger.execute("UPDATE transactions SET posted_date = '2026-06-01' WHERE flow = 'card_payment' AND amount_cents > 0"
                   " AND posted_date LIKE '2026-05%'")
    labels = {n["label"] for n in moneyflow.flows(ledger, "2026-05", "2026-05")["nodes"]}
    assert "Transfers landing after this range" in labels
    assert api.get("/api/flows", params={"from": "2026-06", "to": "2026-01"}).status_code == 422


# ------------------------------------------------------------------------------------ report and calendar
def test_report_states_the_months_totals_and_never_cuts_health(ledger):
    month = queries.summary(ledger, "2026-06")
    text = api.get("/api/report", params={"month": "2026-06"}).json()["markdown"]
    for key in ("income_cents", "spend_cents", "net_cents"):
        assert f"**${month[key] / 100:,.2f}**" in text
    cut = text.split("## What you could cut")[1].split("##")[0]
    assert "DROPBOX" in cut and not any(w in cut for w in ("Health", "Pharmacy", "Fitness", "YMCA", "Rent"))
    assert "DISNEY" in text.split("## Worth a look")[1]
    assert api.get("/api/report", params={"month": "2020-01"}).json()["markdown"] == ""


def events(first, last):
    return api.get("/api/calendar", params={"from": first, "to": last}).json()


def test_calendar_repeats_what_the_ledger_shows(ledger, loan, monkeypatch):
    monkeypatch.setenv("LEDGER_TODAY", "2026-07-02")
    july = {(e["kind"], e["title"]): e for e in events("2026-07-01", "2026-07-31")}
    assert july[("bill", "MAPLE COURT PROPERTY MANAGEMENT")]["date"] == "2026-07-01"
    assert july[("bill", "MAPLE COURT PROPERTY MANAGEMENT")]["status"] == "unverified"   # no July statement yet
    assert july[("loan", "E-bike loan")]["amount_cents"] == -20590 and july[("loan", "E-bike loan")]["date"] == "2026-07-10"
    assert july[("payment_due", "MBNA card payment")]["amount_cents"] == -next(
        a["balance_cents"] for a in queries.accounts(ledger) if a["id"] == "mbna-card")
    assert july[("statement_close", "Amex card statement")]["date"] == "2026-07-31"
    assert sorted(e["date"] for e in events("2026-07-01", "2026-07-31") if e["kind"] == "income") == ["2026-07-15", "2026-07-28"]
    june = events("2026-06-01", "2026-06-30")
    assert {e["status"] for e in june if e["kind"] != "statement_close"} == {"paid"}
    assert all(e["txn_id"] for e in june if e["kind"] == "bill")
    assert api.get("/api/calendar", params={"from": "2026-01-01", "to": "2028-01-01"}).status_code == 422


def test_cashflow_adds_up_day_by_day(ledger, monkeypatch):
    monkeypatch.setenv("LEDGER_TODAY", "2026-07-02")
    out = api.get("/api/calendar/cashflow", params={"to": "2026-08-31"}).json()
    planned = [e for e in events("2026-07-01", "2026-08-31") if e["account_id"] == "scotia-chequing" and e["amount_cents"]]
    assert out["points"][-1]["balance_cents"] == out["start_balance_cents"] + sum(e["amount_cents"] for e in planned)
    assert out["low_point"]["balance_cents"] == min(p["balance_cents"] for p in out["points"])


def test_twice_a_month_keeps_its_two_days():
    assert next_date(date(2026, 1, 28), "semimonthly", date(2026, 1, 15)) == date(2026, 2, 15)
