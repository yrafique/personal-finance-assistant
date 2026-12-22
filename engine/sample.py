"""Invented statements for one invented person, so the project can be tried and tested without real bank data.

    python -m engine.sample [folder]      # writes the files (default: sample/Statements)

Everything comes from a fixed random seed: names, payees and amounts are made up, and well-known chains appear only
so that the keyword rules have something to match. The files carry the columns and lines the parsers read and nothing
else of a bank's design; the PDF says on the page that it is a synthetic sample.
"""
from __future__ import annotations

import csv
import random
import sys
from datetime import date, timedelta
from pathlib import Path

from engine import config

SEED = 20260101
YEAR, MONTHS = 2026, range(1, 7)

# (description, lowest cents, highest cents, times a month)
AMEX_HABITS = [("SOBEYS 1042", 4200, 14800, 4), ("FRESHCO 77", 1800, 7600, 2), ("SECOND CUP 00931", 480, 1150, 7),
               ("RIVERBEND NOODLE DINER", 1600, 4800, 3), ("SKIPTHEDISHES", 2100, 5400, 3), ("ETSY MARKETPLACE", 1500, 9900, 2),
               ("ZEPHYR & OAK 114", 1200, 6400, 1), ("PAPER MOON THEATRE", 1450, 3900, 1)]
RBC_HABITS = [("ULTRAMAR 5518", 3800, 7200, 3), ("CITY PARKING LOT 9", 300, 1800, 4), ("TRANSLINK AUTOLOAD", 2000, 4000, 1),
              ("REXALL 640", 700, 4300, 2), ("LANTERN LANE BOOKS", 1100, 4600, 1)]
MBNA_HABITS = [("RONA HARDWARE 12", 2900, 21000, 1), ("STAPLES 210", 1400, 9900, 2),
               ("YMCA MEMBERSHIP", 5400, 5400, 1), ("OLD NAVY 338", 2200, 11800, 1)]

# An e-bike the shop's lender paid for. Only the payments are on a statement: the loan itself is added in the app.
LOAN = {"name": "E-bike loan", "opened_on": date(YEAR, 1, 20), "opening_cents": 236000, "apr": 8.4, "payment_cents": 20590,
        "match_text": "LAKESHORE CYCLE LOAN PAYMENT", "purchase_category": "Shopping"}


def build(seed: int = SEED) -> dict[str, list[tuple[date, str, int]]]:
    """{account: [(date, description, cents)]}, cents signed as the ledger stores them (negative = money out)."""
    rnd = random.Random(seed)
    amex, rbc, mbna, chequing = [], [], [], []
    owed = {"amex": 0, "rbc": 0, "mbna": 0}
    for m in MONTHS:
        def day(n: int) -> date:
            return date(YEAR, m, n)

        for rows, habits in ((amex, AMEX_HABITS), (rbc, RBC_HABITS), (mbna, MBNA_HABITS)):
            for text, low, high, times in habits:
                rows += [(day(rnd.randint(1, 28)), text, -rnd.randint(low, high)) for _ in range(times)]
        amex += [(day(4), "DISNEY PLUS", -1199 if m < 6 else -1399),   # the price goes up in June
                 (day(9), "PATREON", -900), (day(17), "DROPBOX", -1699)]
        if m == 3:
            amex.append((day(24), "ETSY MARKETPLACE REFUND", 3150))
        if m == 5:
            amex += [(day(19), "CANADA COMPUTERS 941", -14999)] * 2      # charged twice
        if m == 6:
            mbna.append((day(12), "VIA RAIL TICKETS", -48620))
        chequing += [(day(1), "bill payment|MAPLE COURT PROPERTY MANAGEMENT", -147500),
                     (day(6), "bill payment|HYDRO UTILITY", -rnd.randint(6200, 11800)),
                     (day(8), "bill payment|KOODO MOBILE", -5800),
                     (day(11), "abm withdrawal|MAIN BRANCH", -6000),
                     (day(15), "payroll deposit|NORTHWIND PAPER CO", 213340),
                     (day(16), "customer transfer|TRANSFER TO SAVINGS", -30000),
                     (day(22), "e-transfer|SENT TO SAM EXAMPLE", -rnd.randint(2000, 9000)),
                     (day(28), "payroll deposit|NORTHWIND PAPER CO", 213340)]
        if m > LOAN["opened_on"].month:
            chequing.append((day(10), f"bill payment|{LOAN['match_text']}", -LOAN["payment_cents"]))
        # Last month's card balances are paid in full on the 20th and land on the cards on the 21st.
        for card, rows, theirs, ours in (("amex", amex, "PAYMENT RECEIVED - THANK YOU", "AMERICAN EXPRESS PAYMENT"),
                                         ("rbc", rbc, "SCOTIABANK PAYMENT", "RBC VISA PAYMENT"),
                                         ("mbna", mbna, "PAYMENT", "MBNA MASTERCARD PAYMENT")):
            if owed[card] > 0:
                rows.append((day(21), theirs, owed[card]))
                chequing.append((day(20), f"bill payment|{ours}", -owed[card]))
            owed[card] = -sum(c for _, _, c in rows)
    return {"amex": sorted(amex), "rbc": sorted(rbc), "mbna": sorted(mbna), "chequing": sorted(chequing)}


def _money(cents: int) -> str:
    return f"{'-' if cents < 0 else ''}${abs(cents) // 100:,}.{abs(cents) % 100:02d}"


def pdf(lines: list[str]) -> bytes:
    """A one-page text PDF, written by hand so the sample needs no PDF library."""
    esc = [line.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)") for line in lines]
    stream = ("BT /F1 9 Tf 48 750 Td 13 TL " + " ".join(f"({line}) Tj T*" for line in esc) + " ET").encode("ascii")
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
               b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
               b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"]
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)


def mbna_lines(rows: list[tuple[date, str, int]], start: date, end: date, previous: int) -> list[str]:
    charges, credits = -sum(c for *_, c in rows if c < 0), sum(c for *_, c in rows if c > 0)
    return ["SYNTHETIC SAMPLE - NOT A BANK DOCUMENT", f"StatementPeriod:{start:%m/%d/%y}to{end:%m/%d/%y}",
            f"Previous StatementBalance {_money(previous)}", f"Payments {_money(-credits)}",
            f"Subtotal {_money(charges)}", f"YourNew Balance {_money(previous + charges - credits)}", "CreditLimit $6,400.00", "",
            *[f"{d:%m/%d/%y} {d:%m/%d/%y} {text} {1000 + i} {_money(-c)}" for i, (d, text, c) in enumerate(rows)]]


def write(root: Path, seed: int = SEED) -> int:
    """Write one file per account and month under ``root``; returns the number of files."""
    data, files = build(seed), 0
    chequing, owed = 320000, 0
    for m in MONTHS:
        start, end = date(YEAR, m, 1), date(YEAR, m + 1, 1) - timedelta(days=1)
        rows = {k: [r for r in v if start <= r[0] <= end] for k, v in data.items()}

        def path(folder: str, ext: str) -> Path:
            p = root / folder / f"{start}_to_{end}{ext}"
            p.parent.mkdir(parents=True, exist_ok=True)
            return p

        def table(folder: str, header: list[str], body) -> None:
            with path(folder, ".csv").open("w", newline="") as fh:
                csv.writer(fh, lineterminator="\n").writerows([header, *body])

        table("Amex/card", ["Date", "Description", "Amount"],
              [(f"{d:%d %b %Y}", text, f"{-c / 100:.2f}") for d, text, c in rows["amex"]])
        table("RBC/card", ["Account Type", "Account Number", "Transaction Date", "Cheque Number", "Description 1",
                           "Description 2", "CAD$", "USD$"],
              [("Visa", "SAMPLE", f"{d.month}/{d.day}/{d.year}", "", text, "", f"{c / 100:.2f}", "") for d, text, c in rows["rbc"]])
        body = []
        for d, text, c in rows["chequing"]:
            chequing += c
            kind, payee = text.split("|")
            body.append((d.isoformat(), kind, payee, "", "Credit" if c > 0 else "Debit", f"{c / 100:.2f}",
                         f"{chequing / 100:.2f}"))
        table("Scotiabank/chequing", ["Date", "Description", "Sub-description", "Status", "Type of Transaction", "Amount",
                                      "Balance"], reversed(body))   # newest first
        path("MBNA/card", ".pdf").write_bytes(pdf(mbna_lines(rows["mbna"], start, end, owed)))
        owed -= sum(c for *_, c in rows["mbna"])
        files += 4
    return files


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else config.ROOT / "sample" / "Statements"
    print(f"{write(target)} synthetic statement files in {target}")
