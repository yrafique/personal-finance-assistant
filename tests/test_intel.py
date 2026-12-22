"""Categorization cascade, recurring charges and anomalies."""
import json
from types import SimpleNamespace as NS

import numpy as np
import pytest

from engine.intel import anomalies, categorize, local_models, recurring
from engine.ledger import queries


def by_text(conn, text):
    return [queries.get_transaction(conn, r[0]) for r in conn.execute(
        "SELECT id FROM transactions WHERE description_raw LIKE ? ORDER BY posted_date", (f"%{text}%",))]


class FakeClaude:
    """Answers every batch with one category and keeps what it was sent."""

    def __init__(self, category="Shopping", confidence=0.9):
        self.sent, self.messages = [], NS(create=self._create)
        self.category, self.confidence = category, confidence

    def _create(self, **kw):
        self.sent.append(kw)
        items = json.loads(kw["messages"][0]["content"])["transactions"]
        text = json.dumps({"results": [{"i": i["i"], "category": self.category, "confidence": self.confidence} for i in items]})
        return NS(content=[NS(type="text", text=text)], stop_reason="end_turn")


def test_rules_leave_only_unknown_merchants_for_review(ledger):
    queue = queries.review_queue(ledger)
    assert {i["merchant"].split()[0] for i in queue["items"]} == {"LANTERN", "ZEPHYR", "E-TRANSFER"}
    assert by_text(ledger, "MAPLE COURT")[0]["category"] == "Rent"


def test_correction_wins_survives_a_rerun_and_teaches_the_merchant(ledger):
    rows = by_text(ledger, "LANTERN LANE BOOKS")
    for r in rows[:2]:
        queries.correct_transaction(ledger, r["id"], "Education")
    categorize.run(ledger)
    after = by_text(ledger, "LANTERN LANE BOOKS")
    assert {r["category"] for r in after} == {"Education"}
    assert [r["method"] for r in after] == ["manual", "manual"] + ["alias"] * (len(rows) - 2)


def test_owner_rule_beats_a_builtin_and_removing_it_restores_the_builtin(ledger):
    ledger.execute("INSERT INTO rules(pattern, match_type, category, priority) VALUES ('SOBEYS', 'contains', 'Other', 10)")
    categorize.run(ledger)
    assert {r["category"] for r in by_text(ledger, "SOBEYS")} == {"Other"}
    ledger.execute("DELETE FROM rules")
    categorize.run(ledger)
    assert {r["category"] for r in by_text(ledger, "SOBEYS")} == {"Groceries"}


def test_a_category_must_fit_the_flow(ledger):
    ledger.execute("INSERT INTO rules(pattern, match_type, category, priority) VALUES ('SOBEYS', 'contains', 'Income', 10)")
    categorize.run(ledger)
    assert {r["category"] for r in by_text(ledger, "SOBEYS")} == {"Groceries"}


def test_dry_run_writes_nothing(ledger):
    before = ledger.execute("SELECT COUNT(*) FROM categorizations").fetchone()[0]
    ledger.execute("INSERT INTO rules(pattern, match_type, category) VALUES ('SOBEYS', 'contains', 'Other')")
    assert categorize.run(ledger, dry_run=True).decisions
    assert ledger.execute("SELECT COUNT(*) FROM categorizations").fetchone()[0] == before


def test_claude_gets_only_the_leftovers_and_no_names(ledger):
    client = FakeClaude()
    categorize.run(ledger, claude_client=client)
    sent = json.dumps([r["messages"] for r in client.sent])
    assert "LANTERN" in sent and "SOBEYS" not in sent
    assert "SAM EXAMPLE" not in sent and "amex-card" not in sent
    assert {i["category"] for i in queries.review_queue(ledger)["items"]} == {"Transfers to people"}


def test_unsure_or_failing_claude_leaves_rows_in_review(ledger, monkeypatch):
    total = queries.review_queue(ledger)["total"]
    categorize.run(ledger, claude_client=FakeClaude(confidence=0.5))
    assert queries.review_queue(ledger)["total"] == total
    monkeypatch.setattr(categorize.time, "sleep", lambda s: None)
    broken = NS(messages=NS(create=lambda **kw: 1 / 0))
    assert categorize.run(ledger, claude_client=broken).skipped["claude"] == "error: ZeroDivisionError"
    assert queries.review_queue(ledger)["total"] == total


def test_embedding_step_matches_near_identical_merchants_only(ledger, monkeypatch):
    def embed(names):
        return [np.array([1.0, 0.0]) if "LANTERN" in n or "SOBEYS" in n else np.array([0.0, 1.0]) if "ZEPHYR" not in n
                else np.array([0.8, 0.6]) for n in names]
    monkeypatch.setattr(local_models, "get_embedder", lambda: NS(name="fake", embed=embed))
    categorize.run(ledger)
    assert {(r["category"], r["method"]) for r in by_text(ledger, "LANTERN LANE")} == {("Groceries", "embedding")}
    assert {r["category"] for r in by_text(ledger, "ZEPHYR")} == {None}


def test_local_model_only_suggests(ledger, monkeypatch):
    def complete(system, user, **kw):
        items = json.loads(user)["transactions"]
        return json.dumps({"results": [{"i": i["i"], "category": "Clothing", "confidence": 0.99} for i in items]})
    total = queries.review_queue(ledger)["total"]
    monkeypatch.setattr(local_models, "get_local_llm", lambda: NS(name="fake", complete=complete))
    categorize.run(ledger)
    queue = queries.review_queue(ledger)
    assert queue["total"] == total
    assert {(i["category"], i["method"]) for i in queue["items"]} == {("Clothing", "local_llm"), ("Transfers to people", "rule")}


def test_recurring_finds_the_planted_bills_and_not_the_habits(ledger):
    found = {r["merchant"]: r for r in recurring.recurring(ledger)}
    names = " ".join(found)
    assert all(n in names for n in ("DISNEY PLUS", "DROPBOX", "KOODO", "MAPLE COURT"))
    assert not any(n in names for n in ("SOBEYS", "SECOND CUP", "SKIPTHEDISHES"))
    assert found["DROPBOX"]["cadence"] == "monthly" and found["DROPBOX"]["next_date"].startswith("2026-07")


def test_anomalies_find_the_planted_duplicate_and_price_rise(ledger):
    found = anomalies.anomalies(ledger)
    kinds = {(a["kind"], a.get("merchant")) for a in found}
    assert ("duplicate", "CANADA COMPUTERS") in kinds and ("price_increase", "DISNEY PLUS") in kinds


@pytest.mark.parametrize("reply", ["not json", '{"results": "x"}', '{"results": [{"i": 99, "category": "Rent"}]}'])
def test_a_bad_model_reply_is_ignored(ledger, monkeypatch, reply):
    total = queries.review_queue(ledger)["total"]
    monkeypatch.setattr(local_models, "get_local_llm", lambda: NS(name="fake", complete=lambda *a, **k: reply))
    categorize.run(ledger)
    assert queries.review_queue(ledger)["total"] == total
