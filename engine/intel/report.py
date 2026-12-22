"""The monthly report: a page of plain sentences about one month. Written from the ledger by this code, with no model."""
from __future__ import annotations

from datetime import date

from engine.ledger import queries

from . import anomalies, recurring

# Never offered as something to cut.
HEALTH = {"Health", "Pharmacy", "Fitness"}
FIXED = {"Rent", "Utilities", "Phone & Internet", "Insurance", "Interest", "Bank Fees", "Loan Payment",
         "Taxes & Government", "Transfers to people", queries.UNCATEGORIZED}


def _money(cents: int) -> str:
    return f"{'-' if cents < 0 else ''}${abs(cents) / 100:,.2f}"


def report(conn, month: str) -> str:
    now = queries.summary(conn, month)
    if not now["transaction_count"]:
        return ""
    before = {c["category"]: c["cents"] for c in queries.summary(conn, queries.prev_month(month))["by_category"]}
    spent, cats = now["spend_cents"], {c["category"]: c["cents"] for c in now["by_category"]}
    lines = ["## Where the money went",
             f"You brought in **{_money(now['income_cents'])}** and spent **{_money(spent)}**, leaving **{_money(now['net_cents'])}**.", ""]
    lines += [f"- {name}: {_money(cents)} ({cents / spent:.0%})" for name, cents in list(cats.items())[:8] if cents > 0 and spent > 0]
    change = now["vs_prev"]["spend_delta_cents"]
    if before:
        lines += ["", "## Compared with last month", f"- **Spending:** {'up' if change > 0 else 'down'} {_money(abs(change))}, from "
                  f"{_money(now['vs_prev']['prev_spend_cents'])}"]
        moved = sorted(((name, cats.get(name, 0) - before.get(name, 0)) for name in {*cats, *before}),
                       key=lambda m: (-abs(m[1]), m[0]))
        lines += [f"- {name}: {'up' if d > 0 else 'down'} {_money(abs(d))}, from {_money(before.get(name, 0))}"
                  for name, d in moved[:5] if d]
    choices = [(name, c) for name, c in cats.items() if c > 0 and name not in HEALTH | FIXED]
    subscriptions = [r for r in recurring.recurring(conn) if r["kind"] == "subscription" and r["category"] not in HEALTH]
    if choices or subscriptions:
        lines += ["", "## What you could cut"]
        lines += [f"- {name}: a quarter less would have saved {_money(round(c / 4))}" for name, c in choices[:3]]
        lines += [f"- {r['merchant']}, {r['cadence']}: {_money(-r['monthly_cents'])} a month" for r in subscriptions[:4]]
    flags = [a for a in anomalies.anomalies(conn, 40, month) if (a.get("posted_date") or "")[:7] == month]
    if flags:
        lines += ["", "## Worth a look", *[f"- {a['message']}" for a in flags[:6]]]
    if queries.UNCATEGORIZED in cats:
        n = next(c["count"] for c in now["by_category"] if c["category"] == queries.UNCATEGORIZED)
        lines += ["", f"_{n} {'purchase' if n == 1 else 'purchases'} this month still {'needs' if n == 1 else 'need'} a category._"]
    return "\n".join(lines)


def last_full_month(conn, today: date) -> str | None:
    months = [m["month"] for m in queries.months(conn)]
    return next((m for m in reversed(months) if m < today.strftime("%Y-%m")), months[-1] if months else None)
