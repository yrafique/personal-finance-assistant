"""What may leave the machine: nothing by default, and only redacted text when Claude is turned on."""
import json
import socket
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient

from engine import sample
from engine.api.app import app
from engine.ingest.importer import run_import
from engine.intel import ask, categorize, llm
from engine.intel.ask import SQLRejected, open_readonly, run_sql, schema_description
from engine.intel.redact import find_leaks, redact_text, redact_value
from engine.ledger import loans


def test_no_connection_is_opened_by_default(monkeypatch, tmp_path):
    def refuse(self, address):
        raise AssertionError(f"tried to connect to {address}")
    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket.socket, "connect_ex", refuse)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "placeholder")  # a key alone must not switch Claude on
    sample.write(tmp_path / "Statements")
    run_import()
    result = categorize.run()
    assert result.skipped["claude"] == llm.NOT_AVAILABLE_REASON
    api = TestClient(app)
    for path in ("health", "summary", "recurring", "anomalies"):
        assert api.get(f"/api/{path}").status_code == 200
    assert api.post("/api/ask", json={"question": "How much on groceries?"}).status_code == 503


def test_claude_needs_both_the_switch_and_a_credential(monkeypatch):
    monkeypatch.setattr(llm, "_cli_auth_status", lambda: {"logged_in": False, "method": "none"})
    llm.forget_auth_status()
    assert llm.auth_mode() == "off"
    monkeypatch.setenv("LEDGER_ENABLE_CLAUDE", "1")
    assert llm.auth_mode() == "none"
    monkeypatch.setenv("ANTHROPIC_API_KEY", "placeholder")
    assert llm.auth_mode() == "api_key"


@pytest.mark.parametrize("text, gone", [
    ("E-TRANSFER TO ROBIN SAMPLE", "ROBIN"),
    ("INTERAC E-TRANSFER SENT ROBIN SAMPLE", "ROBIN"),
    ("e-transfer Robin Sample", "Robin"),
    ("mail robin@example.com", "robin@"),
    ("call 613-555-0100", "555"),
    ("card ending in 0000", "0000"),
    ("acct 00000-000 0000000", "0000000"),
    ("12 Example Street K0A 0A0", "K0A"),
])
def test_redaction(text, gone):
    out = redact_text(text)
    assert gone not in out and not find_leaks(out)


def test_configured_names_are_removed_even_when_squashed(monkeypatch):
    monkeypatch.setenv("LEDGER_OWNER_NAMES", "Robin Sample")
    assert "SAMPLE" not in redact_text("PAYROLL ROBINSAMPLE 2026-01-02").upper()


def test_amounts_and_dates_survive():
    row = {"account_id": "amex-card", "amount_cents": -1234567, "posted_date": "2026-01-02", "description": "SHOP $12,345.67"}
    out = redact_value(row)
    assert (out["amount_cents"], out["posted_date"], out["description"]) == (-1234567, "2026-01-02", "SHOP $12,345.67")
    assert out["account_ref"].startswith("acct_") and "amex-card" not in str(out)


@pytest.mark.parametrize("sql", [
    "INSERT INTO rules(pattern) VALUES ('x')", "DROP TABLE transactions", "ATTACH DATABASE 'x.db' AS x", "SELECT 1; SELECT 2",
    "PRAGMA writable_schema = 1", "WITH x AS (SELECT 1) DELETE FROM transactions", "/* hi */ UPDATE rules SET pattern = 'x'", ""])
def test_only_one_select_is_allowed(ledger, sql):
    with pytest.raises(SQLRejected):
        run_sql(sql)
    assert ledger.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] > 300


def test_connection_itself_refuses_writes(ledger):
    ro = open_readonly()
    for sql in ("INSERT INTO rules(pattern) VALUES ('x')", "ATTACH DATABASE ':memory:' AS m", "DROP TABLE rules"):
        with pytest.raises(Exception, match="authorized|readonly|prohibited"):
            ro.execute(sql)
    ro.close()


@pytest.mark.parametrize("sql", [
    "SELECT account_id AS x FROM transactions",
    "SELECT x FROM (SELECT account_id AS x FROM transactions)",
    "WITH v_transactions AS (SELECT account_id AS x FROM transactions) SELECT x FROM v_transactions",
    "WITH v_accounts(x) AS (SELECT id FROM accounts) SELECT x FROM v_accounts",
    'WITH "v_accounts" AS MATERIALIZED (SELECT id AS x FROM accounts) SELECT x FROM v_accounts',
    "SELECT x FROM (SELECT id AS x FROM accounts) AS v_accounts",
])
def test_account_ids_cannot_be_read(ledger, sql):
    try:
        rows = run_sql(sql)["rows"]
    except SQLRejected:
        return
    assert all(r == [None] for r in rows)


def test_bank_connections_and_loan_ids_are_hidden(ledger):
    loans.add(ledger, "Bike loan", "2026-01-20", 100_00, 5, 10_00, "LAKESHORE CYCLE")
    for table in ("plaid_items", "plaid_accounts"):
        with pytest.raises(SQLRejected):
            run_sql(f"SELECT COUNT(*) FROM {table}")
        assert table not in schema_description()
    assert run_sql("SELECT id FROM loans")["rows"] == [[None]]
    assert run_sql("SELECT DISTINCT source_ref FROM transactions")["rows"] == [[None]]


def test_endless_query_is_stopped(ledger):
    with pytest.raises(SQLRejected, match="stopped"):
        run_sql("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT COUNT(*) FROM n", timeout_s=0.3)


def test_ask_runs_the_query_and_sends_redacted_rows(ledger):
    sent = []

    class Stream:
        def __init__(self, msg):
            self.msg = msg

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def __iter__(self):
            return iter([NS(type="text", text=b.text) for b in self.msg.content if b.type == "text"])

        def get_final_message(self):
            return self.msg

    def stream(**kw):
        sent.append(json.dumps(kw, default=str))
        usage = NS(input_tokens=1, output_tokens=1, cache_creation_input_tokens=0, cache_read_input_tokens=0)
        if len(sent) == 1:
            sql = "SELECT description_raw, account_id FROM transactions WHERE description_raw LIKE '%SAM EXAMPLE%'"
            return Stream(NS(content=[NS(type="tool_use", id="t1", name="run_sql", input={"sql": sql})], stop_reason="tool_use",
                             usage=usage))
        return Stream(NS(content=[NS(type="text", text="Done.")], stop_reason="end_turn", usage=usage))
    client = NS(messages=NS(stream=stream), beta=NS(messages=NS(stream=stream)))
    events = list(ask.stream_answer("Who did I pay?", client=client, backend="messages"))
    assert [e["type"] for e in events] == ["tool", "text", "done"] and events[0]["row_count"] == 6
    assert "[NAME]" in sent[1] and "scotia-chequing" not in "".join(sent)
