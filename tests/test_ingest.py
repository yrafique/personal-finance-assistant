"""Statement files -> ledger, checked against the rows the synthetic generator started from."""
import shutil
from collections import Counter

import pandas as pd
import pytest

from engine import sample
from engine.ingest.flows import classify, pair_transfer_legs
from engine.ingest.importer import ImportRefused, run_import
from engine.ingest.parsers import (
    dedup_overlapping,
    parse_amex,
    parse_mbna_text,
    parse_rbc,
    parse_scotia_chequing,
    recon_status,
)
from engine.ledger import connect, queries
from engine.money import to_cents

ACCOUNT = {"amex": "amex-card", "rbc": "rbc-card", "mbna": "mbna-card", "chequing": "scotia-chequing"}


def ledger_rows(conn):
    return Counter((r["account_id"], r["posted_date"], r["amount_cents"]) for r in conn.execute(
        "SELECT * FROM transactions WHERE is_stale = 0"))


def expected_rows():
    return Counter((ACCOUNT[k], d.isoformat(), c) for k, rows in sample.build().items() for d, _, c in rows)


@pytest.mark.parametrize("value, cents", [("1.005", 101), (0.1 + 0.2, 30), (-19.99, -1999), ("1234.50", 123450)])
def test_to_cents(value, cents):
    assert to_cents(value) == cents


def test_every_generated_row_reaches_the_ledger_once(ledger):
    assert ledger_rows(ledger) == expected_rows()


def test_import_is_idempotent(statements):
    first = run_import(statements_dir=statements)
    again = run_import(statements_dir=statements)
    assert first["rows_new"] == first["rows_in"] == sum(expected_rows().values())
    assert (again["rows_new"], again["rows_updated"], again["rows_stale"]) == (0, 0, 0)


def test_removed_file_hides_rows_and_keeps_the_correction(statements, tmp_path):
    root = tmp_path / "copy"
    shutil.copytree(statements, root)
    run_import(statements_dir=root)
    victim = root / "RBC/card/2026-06-01_to_2026-06-30.csv"
    with connect() as conn:
        txn = conn.execute("SELECT id FROM transactions WHERE account_id = 'rbc-card' AND posted_date > '2026-06'").fetchone()[0]
        queries.correct_transaction(conn, txn, "Other", None, "mine")
    saved = victim.read_text()
    victim.unlink()
    stats = run_import(statements_dir=root)
    assert stats["rows_stale"] > 0 and stats["rows_new"] == 0
    with connect() as conn:
        assert conn.execute("SELECT is_stale FROM transactions WHERE id = ?", (txn,)).fetchone()[0] == 1
    victim.write_text(saved)
    run_import(statements_dir=root)
    with connect() as conn:
        item = queries.get_transaction(conn, txn)
        assert (item["category"], item["note"]) == ("Other", "mine")


def test_empty_folder_never_hides_the_ledger(statements, tmp_path):
    run_import(statements_dir=statements)
    (tmp_path / "empty").mkdir()
    with pytest.raises(ImportRefused):
        run_import(statements_dir=tmp_path / "empty")
    with connect() as conn:
        assert ledger_rows(conn) == expected_rows()


def test_overlapping_export_adds_nothing(statements, tmp_path):
    root = tmp_path / "copy"
    shutil.copytree(statements, root)
    may, june = (root / f"Amex/card/2026-{m}.csv" for m in ("05-01_to_2026-05-31", "06-01_to_2026-06-30"))
    (root / "Amex/card/2026-05-01_to_2026-06-30.csv").write_text(may.read_text() + june.read_text().split("\n", 1)[1])
    run_import(statements_dir=root)
    with connect() as conn:
        assert ledger_rows(conn) == expected_rows()


def test_identical_charges_in_one_file_are_kept():
    row = {"date": "2026-01-01", "description": "COFFEE", "amount": -4.0}
    assert len(dedup_overlapping([[row, row, row], [row, row]])) == 3


def test_every_statement_with_balances_reconciles_to_the_cent(ledger):
    recon = queries.reconciliation(ledger)
    assert Counter(r["status"] for r in recon) == {"exact": 12, "no_balance": 12}
    assert {r["account_id"] for r in recon if r["status"] == "exact"} == {"mbna-card", "scotia-chequing"}


def test_missing_ledger_row_breaks_reconciliation(ledger):
    ledger.execute("UPDATE transactions SET is_stale = 1 WHERE id = (SELECT id FROM transactions"
                   " WHERE account_id = 'mbna-card' AND posted_date LIKE '2026-03%' LIMIT 1)")
    assert [r["period_start"] for r in queries.reconciliation(ledger) if r["status"] == "break"] == ["2026-03-01"]


def test_missing_month_is_reported_as_a_gap(statements, tmp_path):
    root = tmp_path / "copy"
    shutil.copytree(statements, root)
    (root / "Amex/card/2026-03-01_to_2026-03-31.csv").unlink()
    run_import(statements_dir=root)
    with connect() as conn:
        gaps = {c["account_id"]: c["missing_periods"] for c in queries.coverage(conn, sample.date(2026, 6, 30))}
    assert gaps.pop("amex-card") == [{"start": "2026-03-01", "end": "2026-03-31"}]
    assert not any(gaps.values())


# ------------------------------------------------------------------------------------ parsers
def test_parsers_refuse_a_file_from_another_bank(statements):
    rbc = next((statements / "RBC/card").glob("*.csv"))
    amex = next((statements / "Amex/card").glob("*.csv"))
    assert recon_status(parse_amex(rbc)) == recon_status(parse_rbc(amex)) == recon_status(parse_scotia_chequing(amex)) == "failed"


@pytest.mark.parametrize("folder, parse", [("Amex/card", parse_amex), ("Scotiabank/chequing", parse_scotia_chequing)])
def test_xlsx_with_a_preamble_reads_like_the_csv(statements, tmp_path, folder, parse):
    source = next((statements / folder).glob("*.csv"))
    table = pd.read_csv(source, dtype=str, header=None, keep_default_na=False)
    pd.concat([pd.DataFrame([["Account summary"]]), table]).to_excel(tmp_path / "a.xlsx", index=False, header=False)
    assert parse(tmp_path / "a.xlsx") == parse(source)


def test_pending_rows_are_left_out_and_a_broken_balance_is_a_mismatch(tmp_path):
    head = "Date,Description,Sub-description,Status,Type of Transaction,Amount,Balance\n"
    good = tmp_path / "a.csv"
    good.write_text(head + "2026-01-03,pos purchase,SHOP C,pending,Debit,-5.00,\n2026-01-02,pos purchase,SHOP B,,Debit,-20.00,70.00\n"
                    "2026-01-01,pos purchase,SHOP A,,Debit,-10.00,90.00\n")
    p = parse_scotia_chequing(good)
    assert (len(p.rows), p.opening, p.closing, recon_status(p)) == (2, 100.0, 70.0, "complete")
    good.write_text(good.read_text().replace("-20.00", "-2.00"))
    assert recon_status(parse_scotia_chequing(good)) == "mismatch"


def test_mbna_total_mismatch_is_caught():
    text = ("StatementPeriod: 01/01/26 to 01/31/26\nPrevious StatementBalance $0.00\nPayments $0.00\nSubtotal $30.00\n"
            "YourNew Balance $30.00\n01/05/26 01/05/26 SHOP A 1001 $10.00\n01/06/26 01/06/26 SHOP B 1002 $20.00\n")
    assert recon_status(parse_mbna_text(text)) == "complete"
    assert recon_status(parse_mbna_text(text.replace("01/06/26 01/06/26 SHOP B 1002 $20.00\n", ""))) == "mismatch"


# -------------------------------------------------------------------------------------- flows
@pytest.mark.parametrize("text, cents, card, flow", [
    ("PAYMENT RECEIVED - THANK YOU", 5000, True, "card_payment"),
    ("bill payment MASTERCARD", -5000, False, "card_payment"),
    ("transfer TRANSFER TO SAVINGS", -5000, False, "own_transfer"),
    ("SHOP REFUND", 500, True, "refund"),
    ("payroll dep. EXAMPLE INC", 500, False, "income"),
    ("SHOP", -500, True, "spend"),
])
def test_classify(text, cents, card, flow):
    assert classify(text, cents, card) == flow


def test_own_name_transfer_is_not_spending(monkeypatch):
    text = "e-transfer E-TRANSFER TO ROBIN SAMPLE"
    assert classify(text, -100, False) == "spend"
    monkeypatch.setenv("LEDGER_OWNER_NAMES", "Robin Sample")
    assert classify(text, -100, False) == "own_transfer"


def test_two_halves_of_a_transfer_get_one_flow():
    def row(i, account, cents, text, flow):
        return {"id": i, "account_id": account, "posted_date": "2026-01-05", "amount_cents": cents, "description_raw": text, "flow": flow}
    rows = [row("a", "chq", -900, "TRANSFER TO SAVINGS", "own_transfer"), row("b", "sav", 900, "DEPOSIT", "income"),
            row("c", "card", 900, "SHOP", "refund")]
    pair_transfer_legs(rows)
    assert [r["flow"] for r in rows] == ["own_transfer", "own_transfer", "refund"]


def test_card_payments_net_to_zero_and_are_not_spending(ledger):
    total = ledger.execute("SELECT SUM(amount_cents) FROM transactions WHERE flow = 'card_payment'").fetchone()[0]
    assert total == 0
    spent = -sum(c for k, rows in sample.build().items() for _, text, c in rows
                 if classify(text, c, k != "chequing") in ("spend", "refund"))
    assert sum(m["spend_cents"] for m in queries.months(ledger)) == spent
