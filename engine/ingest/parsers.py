"""Per-source statement parsers. Each returns plain rows plus the facts the file prints about itself.

INTERNAL SIGN CONVENTION (everything downstream relies on it): amount < 0 is money OUT of the owner's pocket,
amount > 0 is money IN. Each source prints signs its own way, so each parser normalizes here, at the boundary:

    Amex export (.csv/.xlsx)            positive = charge             -> amount = -printed
    RBC card export (.csv)              already negative = purchase   -> amount = printed
    Scotiabank chequing export          signed                        -> amount = printed, checked against
      (.csv/.xlsx)                                                       the running balance
    MBNA card statement (.pdf)          "$1.00" charge, "-$1.00" credit -> charge negative, credit positive

The expected_* totals are what the file itself says the rows should add up to, so a dropped, doubled or
mis-signed row is caught (see ``recon_status``).
"""
from __future__ import annotations

import re
import warnings
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

import pandas as pd

_NUM = r"\d{1,3}(?:,\d{3})*\.\d{2}"


@dataclass
class Parsed:
    rows: list[dict] = field(default_factory=list)     # {date, description, amount, n}
    expected_debits: float | None = None               # None = the file prints no such total
    expected_credits: float | None = None
    opening: float | None = None                       # as printed (a card's is the amount owed)
    closing: float | None = None
    credit_limit: float | None = None
    period: tuple[str, str] | None = None              # printed in the file
    note: str = ""
    failed: bool = False                               # not a file this parser recognises

    @property
    def debits(self) -> float:
        return round(-sum(r["amount"] for r in self.rows if r["amount"] < 0), 2)

    @property
    def credits(self) -> float:
        return round(sum(r["amount"] for r in self.rows if r["amount"] > 0), 2)


def recon_status(p: Parsed) -> str:
    """complete        both expected totals known and equal to the parsed rows
    totals_missing  parsed, but the file prints nothing to check against
    mismatch        an expected total differs from the parsed rows
    failed          not recognised; no rows used"""
    if p.failed:
        return "failed"
    pairs = [(p.expected_debits, p.debits), (p.expected_credits, p.credits)]
    if any(e is not None and abs(e - got) >= 0.005 for e, got in pairs):
        return "mismatch"
    return "totals_missing" if any(e is None for e, _ in pairs) else "complete"


def _money(s) -> float:
    return float(str(s).replace(",", "").replace("$", ""))


def _row(d: date, description, amount: float, n: int) -> dict:
    return {"date": d.strftime("%Y-%m-%d"), "description": " ".join(str(description).split()), "amount": round(amount, 2), "n": n}


def _table(path: Path, header: str) -> pd.DataFrame:
    """A .csv/.xlsx export as strings, starting at the row whose cells include ``header`` (an .xlsx may have a
    preamble above it)."""
    if path.suffix.lower() == ".csv":
        df = pd.read_csv(path, dtype=str, encoding="utf-8-sig", keep_default_na=False)
        df.columns = [str(c).strip() for c in df.columns]
        return df
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # openpyxl: "no default style"
        raw = pd.read_excel(path, header=None, dtype=object, keep_default_na=False)
    for i, r in enumerate(raw.itertuples(index=False)):
        cells = [str(c).strip() for c in r]
        if header in cells:
            df = raw.iloc[i + 1:].astype(str)
            df.columns = cells
            return df.reset_index(drop=True)
    return pd.DataFrame()


# --------------------------------------------------------------------------------------------- Amex
def parse_amex(path: Path) -> Parsed:
    df = _table(path, "Date")
    if not {"Date", "Description", "Amount"} <= set(df.columns):
        return Parsed(note="not an Amex transaction export", failed=True)
    rows = []
    for n, (raw, desc, amt) in enumerate(zip(df["Date"], df["Description"], df["Amount"])):
        try:
            rows.append(_row(datetime.strptime(raw.strip(), "%d %b %Y"), desc, -_money(amt), n))
        except ValueError:
            continue  # blank and footer lines
    return Parsed(rows, note="export has no printed totals")


# ---------------------------------------------------------------------------------------------- RBC
def parse_rbc(path: Path) -> Parsed:
    """The account-number column is never copied into the rows."""
    df = _table(path, "Transaction Date")
    if not {"Transaction Date", "Description 1", "CAD$"} <= set(df.columns):
        return Parsed(note="not an RBC transaction export", failed=True)
    second = df["Description 2"] if "Description 2" in df.columns else [""] * len(df)
    rows = []
    for n, (raw, d1, d2, cad) in enumerate(zip(df["Transaction Date"], df["Description 1"], second, df["CAD$"])):
        try:
            rows.append(_row(datetime.strptime(raw.strip(), "%m/%d/%Y"), f"{d1} {d2}", _money(cad), n))
        except ValueError:
            continue
    return Parsed(rows, note="export has no printed totals")


# ------------------------------------------------------------------------------- Scotiabank chequing
def parse_scotia_chequing(path: Path) -> Parsed:
    """Newest row first. Every amount is checked against the change in the running balance; the oldest row has no
    earlier balance to compare with, so it is taken as printed."""
    df = _table(path, "Date")
    if not {"Date", "Description", "Sub-description", "Amount"} <= set(df.columns):
        return Parsed(note="not a Scotiabank transaction export", failed=True)
    empty = [""] * len(df)
    status = df["Status"] if "Status" in df.columns else empty
    balance = df["Balance"] if "Balance" in df.columns else empty
    rows, balances = [], []
    for n, (raw, kind, payee, amt, st, bal) in enumerate(zip(df["Date"], df["Description"], df["Sub-description"],
                                                             df["Amount"], status, balance)):
        if st.strip().lower() == "pending":  # not posted yet: it would be counted again once it posts
            continue
        try:
            rows.append(_row(datetime.strptime(raw.strip()[:10], "%Y-%m-%d"), f"{kind} {payee}", _money(amt), n))
        except ValueError:
            continue
        try:
            balances.append(_money(bal))
        except ValueError:
            balances.append(None)
    if not rows:
        return Parsed(note="no transaction rows", failed=True)
    if None in balances:
        return Parsed(rows, note="export has no running balance to check against")
    opening = round(balances[-1] - rows[-1]["amount"], 2)
    moves = [round(b - before, 2) for b, before in zip(balances, [*balances[1:], opening])]
    breaks = sum(abs(m - r["amount"]) >= 0.005 for m, r in zip(moves, rows))
    return Parsed(rows, expected_debits=round(-sum(m for m in moves if m < 0), 2),
                  expected_credits=round(sum(m for m in moves if m > 0), 2), opening=opening, closing=balances[0],
                  note=f"running balance does not follow the rows at {breaks} place(s)" if breaks
                  else "checked against the running balance")


# --------------------------------------------------------------------------------------------- MBNA
# PDF text loses most spaces, hence the "\s*" between words.
_MBNA_PERIOD = re.compile(r"StatementPeriod:\s*(\d{2})/(\d{2})/(\d{2})\s*to\s*(\d{2})/(\d{2})/(\d{2})")
_MBNA_LINE = re.compile(r"^(\d{2}/\d{2}/\d{2})\s+\d{2}/\d{2}/\d{2}\s+(.+?)(?:\s+\d{3,6})?\s+(-?)\$(" + _NUM + r")$")
_MBNA_SUM = {k: re.compile(r"^" + p + r"\s*(-?)\$(" + _NUM + r")", re.M) for k, p in (
    ("payments", r"Payments"), ("credits", r"(?:Other\s*)?Credits"), ("subtotal", r"Subtotal"),
    ("previous", r"Previous\s*Statement\s*Balance"), ("new", r"Your\s*New\s*Balance"), ("limit", r"Credit\s*Limit"))}


def parse_mbna_text(text: str) -> Parsed:
    """Debits are checked against the printed "Subtotal" (all charges), credits against "Payments" (+ "Credits"
    when printed), and the summary itself must satisfy previous + charges - credits = new balance."""
    mp = _MBNA_PERIOD.search(text)
    if not mp:
        return Parsed(note="no statement period", failed=True)
    g = [int(x) for x in mp.groups()]
    period = (date(2000 + g[2], g[0], g[1]).isoformat(), date(2000 + g[5], g[3], g[4]).isoformat())
    rows = []
    for line in text.split("\n"):
        m = _MBNA_LINE.match(line.strip())
        if m:
            value = _money(m.group(4))
            rows.append(_row(datetime.strptime(m.group(1), "%m/%d/%y"), m.group(2),
                             value if m.group(3) else -value, len(rows)))
    found = {k: (-1 if m.group(1) else 1) * _money(m.group(2)) for k, rx in _MBNA_SUM.items() if (m := rx.search(text))}
    out = Parsed(rows, opening=found.get("previous"), closing=found.get("new"), credit_limit=found.get("limit"),
                 period=period)
    if "subtotal" not in found or "payments" not in found:
        out.note = "printed summary totals not found"
        return out
    out.expected_debits = found["subtotal"]
    out.expected_credits = round(-found["payments"] - found.get("credits", 0.0), 2)
    if "previous" in found and "new" in found:
        gap = round(found["new"] - (found["previous"] + out.expected_debits - out.expected_credits), 2)
        if gap:
            out.expected_debits = round(out.expected_debits + gap, 2)
            out.note = "the printed summary does not add up to the new balance"
    return out


def parse_mbna(path: Path) -> Parsed:
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        return parse_mbna_text("\n".join(p.extract_text() or "" for p in pdf.pages))


# ---------------------------------------------------------------------------------------- sources
@dataclass(frozen=True)
class Source:
    folder: str        # under Statements/
    institution: str
    name: str
    type: str          # depository | credit
    extensions: tuple[str, ...]
    parse: object


SOURCES: dict[str, Source] = {
    "amex-card": Source("Amex/card", "American Express", "Amex card", "credit", (".csv", ".xlsx"), parse_amex),
    "mbna-card": Source("MBNA/card", "MBNA", "MBNA card", "credit", (".pdf",), parse_mbna),
    "rbc-card": Source("RBC/card", "RBC", "RBC card", "credit", (".csv",), parse_rbc),
    "scotia-chequing": Source("Scotiabank/chequing", "Scotiabank", "Scotiabank chequing", "depository",
                              (".csv", ".xlsx"), parse_scotia_chequing),
}

_PERIOD_NAME = re.compile(r"(\d{4}-\d{2}-\d{2})_to_(\d{4}-\d{2}-\d{2})")


def period_of(path: Path, p: Parsed) -> tuple[str | None, str | None]:
    """The printed period, else the one in the file name (2026-01-01_to_2026-01-31.csv), else the row dates."""
    if p.period:
        return p.period
    m = _PERIOD_NAME.search(path.name)
    if m:
        return m.group(1), m.group(2)
    dates = sorted(r["date"] for r in p.rows)
    return (dates[0], dates[-1]) if dates else (None, None)


def dedup_overlapping(files: list[list[dict]]) -> list[dict]:
    """Exports can overlap (a yearly file over monthly ones). Identical charges on one day are real (three coffees
    of the same price), so instead of dropping duplicates keep, for each (date, description, amount), the most
    copies seen in any single file; earlier files win for which concrete rows are kept."""
    kept: dict[tuple, int] = {}
    out = []
    for rows in files:
        seen: dict[tuple, int] = {}
        for r in rows:
            k = (r["date"], r["description"].upper(), r["amount"])
            seen[k] = seen.get(k, 0) + 1
            if seen[k] > kept.get(k, 0):
                out.append(r)
        for k, c in seen.items():
            kept[k] = max(kept.get(k, 0), c)
    return out
