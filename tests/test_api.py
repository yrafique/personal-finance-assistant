from fastapi.testclient import TestClient

from engine.api.app import app
from engine.intel.config import CATEGORIES

api = TestClient(app)


def test_reads(ledger):
    assert api.get("/api/health").json()["db_rows"] > 300
    month = api.get("/api/summary").json()
    assert month["month"] == "2026-06" and month["spend_cents"] == sum(c["cents"] for c in month["by_category"])
    assert [m["month"] for m in api.get("/api/months").json()] == [f"2026-0{i}" for i in range(1, 7)]
    assert set(api.get("/api/categories").json()) == set(CATEGORIES)
    for path in ("accounts", "coverage", "reconciliation", "recurring", "anomalies", "review-queue"):
        assert api.get(f"/api/{path}").status_code == 200
    assert api.get("/api/report").json()["month"] == "2026-05"   # June is not over yet


def test_transaction_filters_page_without_gaps(ledger):
    total = api.get("/api/transactions", params={"month": "2026-05", "limit": 1}).json()["total"]
    ids = [i["id"] for off in range(0, total, 7)
           for i in api.get("/api/transactions", params={"month": "2026-05", "limit": 7, "offset": off}).json()["items"]]
    assert len(ids) == len(set(ids)) == total
    hits = api.get("/api/transactions", params={"q": "sobeys", "category": "Groceries"}).json()
    assert hits["total"] and all("SOBEYS" in i["description_raw"] for i in hits["items"])
    assert api.get("/api/transactions", params={"q": "%"}).json()["total"] == 0


def test_correction_moves_the_money_between_categories(ledger):
    item = api.get("/api/review-queue").json()["items"][0]
    month = item["posted_date"][:7]

    def spent(name):
        rows = api.get("/api/summary", params={"month": month}).json()["by_category"]
        return next((c["cents"] for c in rows if c["category"] == name), 0)
    old = item["category"] or "Uncategorized"
    before = spent("Education"), spent(old)
    r = api.patch(f"/api/transactions/{item['id']}", json={"category": "Education"})
    assert r.status_code == 200 and r.json()["category"] == "Education"
    assert (spent("Education") - before[0], spent(old) - before[1]) == (-item["amount_cents"], item["amount_cents"])


def test_bad_input_is_refused(ledger):
    txn = api.get("/api/review-queue").json()["items"][0]["id"]
    assert api.get("/api/summary", params={"month": "2026-13"}).status_code == 422
    assert api.get("/api/transactions", params={"flow": "nope"}).status_code == 422
    assert api.patch(f"/api/transactions/{txn}", json={}).status_code == 422
    assert api.patch(f"/api/transactions/{txn}", json={"category": "Nope"}).status_code == 422
    assert api.patch("/api/transactions/t_none", json={"category": "Other"}).status_code == 404


def test_other_host_names_are_refused():
    assert api.get("/api/health", headers={"host": "evil.example"}).status_code == 400
