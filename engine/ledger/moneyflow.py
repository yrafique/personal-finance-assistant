"""Where money came from and where it went over a range of months, as a graph for the money-flow screen.

Every live row of the range sits on exactly one link, so the diagram can be checked against the ledger:

    money in -> accounts        income, refunds larger than their category's spending, loan proceeds
    account  -> account         both halves of a transfer are one link; opposite transfers are netted
    accounts -> where it went   spending by category (net of refunds), investments, accounts not in this ledger
"""
from __future__ import annotations

from collections import defaultdict

from engine.ledger import queries


def _bucket(r) -> tuple[str, dict, dict]:
    """(what the row is netted with, node when money leaves, node when money arrives)."""
    def node(kind, label, nid=None):
        return {"id": nid or f"{kind}:{label}", "label": label, "kind": kind}
    flow = r["flow"]
    if flow in ("spend", "refund"):
        category = r["category"] or queries.UNCATEGORIZED
        return f"c:{category}", node("category", category), node("income", f"Refunds: {category}")
    if flow == "income":
        payroll = any(w in r["description_raw"].upper() for w in ("PAYROLL", "SALARY", "PAY DEP"))
        label = "Payroll" if payroll else "Other income"
        return label, node("outflow", f"{label} reversed"), node("income", label)
    if flow in ("investment_transfer", "retirement_withdrawal"):
        return "invest", node("outflow", "Investments"), node("income", "From investments")
    if flow == "loan_proceeds":
        return "loan", node("outflow", "Loan money used outside this ledger"), node("income", "Loan proceeds")
    if r["pair_id"]:   # the other half is live but outside the range
        return "transit", node("outflow", "Transfers landing after this range"), node("income", "Transfers sent before this range")
    return "outside", node("outflow", "To other accounts"), \
        node("income", "From other accounts")


def _groups(conn, first: str, last: str) -> list[dict]:
    """The links, each with the ids of the rows it is made of."""
    rows = {r["id"]: r for r in conn.execute(
        "SELECT t.*, a.name AS account_name FROM transactions t JOIN accounts a ON a.id = t.account_id"
        " WHERE t.is_stale = 0 AND substr(t.posted_date, 1, 7) BETWEEN ? AND ? ORDER BY t.posted_date, t.id", (first, last))}
    groups: dict[tuple, dict] = {}
    for r in rows.values():
        account = {"id": f"account:{r['account_id']}", "label": r["account_name"], "kind": "account"}
        other = rows.get(r["pair_id"])
        if other:
            if r["account_id"] > other["account_id"]:
                continue   # the half on the account that sorts first carries the link
            there = {"id": f"account:{other['account_id']}", "label": other["account_name"], "kind": "account"}
            key, away, back = there["id"], there, there
        else:
            key, away, back = _bucket(r)
        g = groups.setdefault((account["id"], key), {"account": account, "out": away, "in": back, "cents": 0, "ids": []})
        g["cents"] += r["amount_cents"]
        g["ids"].append(r["id"])
    return [g for g in groups.values() if g["cents"]]


def flows(conn, first: str, last: str) -> dict:
    nodes, links = {}, defaultdict(lambda: {"cents": 0, "count": 0})
    for g in _groups(conn, first, last):
        source, target = (g["account"], g["out"]) if g["cents"] < 0 else (g["in"], g["account"])
        nodes[source["id"]], nodes[target["id"]] = source, target
        link = links[(source["id"], target["id"])]
        link["cents"] += abs(g["cents"])
        link["count"] += len(g["ids"])
    return {"from": first, "to": last, "nodes": list(nodes.values()),
            "links": [{"source": s, "target": t, **v} for (s, t), v in links.items()]}


def rows_behind(conn, first: str, last: str, node: str | None = None, link: tuple[str, str] | None = None) -> list[dict]:
    """The transactions a node or a link is made of; their amounts add up to it."""
    ids = []
    for g in _groups(conn, first, last):
        ends = (g["account"]["id"], g["out"]["id"]) if g["cents"] < 0 else (g["in"]["id"], g["account"]["id"])
        if ends == link or node in ends:
            ids += g["ids"]
    return queries.by_ids(conn, ids)
