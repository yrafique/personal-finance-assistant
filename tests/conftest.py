import pytest

from engine import sample
from engine.ingest.importer import run_import
from engine.intel import categorize, local_models
from engine.ledger import connect


@pytest.fixture(autouse=True)
def _isolated(monkeypatch, tmp_path):
    """A ledger in a temp folder, no Claude, no local models, nothing read from the developer's own settings."""
    import os
    for name in [n for n in os.environ if n.startswith(("LEDGER_", "PLAID_"))] + ["ANTHROPIC_API_KEY"]:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("LEDGER_DB", str(tmp_path / "ledger.db"))
    monkeypatch.setenv("LEDGER_STATEMENTS_DIR", str(tmp_path / "Statements"))
    monkeypatch.setenv("LEDGER_TODAY", "2026-06-30")
    monkeypatch.setattr(local_models, "_available", lambda repo_id: False)


@pytest.fixture(scope="session")
def statements(tmp_path_factory):
    root = tmp_path_factory.mktemp("synthetic") / "Statements"
    sample.write(root)
    return root


@pytest.fixture
def ledger(statements, tmp_path):
    """The synthetic statements, imported and categorized with the rules only."""
    run_import(tmp_path / "ledger.db", statements)
    with connect() as conn:
        categorize.run(conn)
        yield conn
