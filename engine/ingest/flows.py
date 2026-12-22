"""What kind of money movement a row is, before anyone asks what it was spent on.

Only ``spend`` counts as spending and only ``income`` as income: paying a card, moving money between your own
accounts and investing are neither, and counting them is how a budget double-counts.
"""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import date

from engine.intel.merchants import ETRANSFER, names_owner

# Matched on the description upper-cased with everything but letters and digits removed, because exports and PDF
# text drop spaces unpredictably. (flow, direction, pattern); direction "in" / "out" / None. First match wins.
_FLOW_RULES = [
    ("card_payment", None, re.compile(
        r"PAYMENTRECEIVED|PAYMENTTHANKYOU|THANKYOUPAYMENT|AUTOMATICPAYMENT|AUTOPAY|^PAYMENT$"
        r"|(CREDITCARD|VISA|MASTERCARD|AMEX|AMERICANEXPRESS)\d*(BILL)?(PAYMENT|PYMT|PMT)"
        r"|BILLPAYMENT\w*(MASTERCARD|VISA|AMEX|AMERICANEXPRESS|CREDITCARD)")),
    ("card_payment", "in", re.compile(r"^(SCOTIABANK|TD|BMO|CIBC|RBC|TANGERINE|DESJARDINS|NATIONALBANK)PAYMENT")),
    ("own_transfer", None, re.compile(
        r"TRANSFER(TO|FROM)(SAV|CHQ|CHEQUING|CHECKING|CREDITCARD|LINEOFCREDIT)|CASHADVANCETO|ETRANSFER(TO|FROM)ME$")),
    ("investment_transfer", None, re.compile(r"BROKERAGE|TRANSFER(TO|FROM)(TFSA|RRSP|FHSA|INVEST)")),
    ("retirement_withdrawal", "in", re.compile(r"RRSP|RRIF|PENSIONPLAN")),
    ("loan_proceeds", "in", re.compile(r"^STUDENTLOAN|^LOANADVANCE")),
]
_REFUND = re.compile(r"(?<!TAX)REFUND|RETURN|REVERSAL|CHARGEBACK|CASHBACK|REWARD")
# A row that can be the other half of a transfer even though no rule named it.
_TRANSFERISH = re.compile(r"TRANSFER|DEPOSIT|WITHDRAWAL|PAYMENT|CASHADVANCE")
MOVES = ("card_payment", "own_transfer")
COUNTED = ("spend", "income", "refund")
# Other names a payment may use for an institution.
_ALSO_CALLED = {"AMERICANEXPRESS": "AMEX", "RBC": "ROYALBANK"}


def _collapse(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", s.upper())


def classify(description: str, cents: int, is_card: bool, bank_category: str | None = None) -> str:
    """The flow of one row on its own. Unexplained money in is a refund on a card and income in a bank account.

    A bank feed's own category is trusted for card payments only: it calls cash withdrawals and money sent to
    other people transfers, and those are spending."""
    if names_owner(description):
        return "own_transfer"
    if bank_category == "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT":
        return "card_payment"
    text, incoming = _collapse(description), cents > 0
    for flow, direction, pattern in _FLOW_RULES:
        if (direction is None or (direction == "in") == incoming) and pattern.search(text):
            return flow
    if not incoming:
        return "spend"
    return "refund" if is_card or _REFUND.search(text) else "income"


def pair_transfer_legs(rows: list[dict], institutions: dict[str, str] | None = None, days: int = 5) -> list[tuple[str, str]]:
    """Find the two halves of each movement between the owner's own accounts, give both the same flow (in place)
    and return their (money out, money in) ids.

    A half is a row of the opposite amount on another account within ``days`` days. If only one of the two was
    recognised as a transfer, the other would count as spending or income, so it takes the transfer's flow when it
    reads like money movement. The best pair goes first: a payment that names the other account's institution beats
    a closer date, so an unrelated transfer of the same amount cannot steal a card payment's other half. Rows with
    ``locked`` set keep the flow the owner gave them."""
    institutions = institutions or {}
    credits = defaultdict(list)
    for r in rows:
        if r["amount_cents"] > 0:
            credits[r["amount_cents"]].append(r)
    day = {r["id"]: date.fromisoformat(r["posted_date"]).toordinal() for r in rows}

    def names(r, other) -> bool:
        bank = _collapse(institutions.get(other["account_id"], ""))
        text = _collapse(r["description_raw"])
        return any(w and w in text for w in (bank, _ALSO_CALLED.get(bank)))

    def halves(out, into, gap) -> int | None:
        """0: both already read as this movement; 1: one does, or both are e-transfers; None: not a pair."""
        by_email = [bool(ETRANSFER.search(r["description_raw"])) for r in (out, into)]
        flows = out["flow"], into["flow"]
        if by_email[0] != by_email[1] and "card_payment" in flows:
            return None  # a card is paid by a bill payment, never by an e-transfer
        if all(f in MOVES for f in flows) or flows == ("loan_proceeds", "loan_proceeds"):
            return 0
        for r, other in ((out, into), (into, out)):
            if r["flow"] in MOVES and other["flow"] in COUNTED and not other.get("locked") \
                    and _TRANSFERISH.search(_collapse(other["description_raw"])):
                return 1
        if all(by_email) and gap <= 3 and all(f in COUNTED for f in flows) and not (out.get("locked") or into.get("locked")):
            return 1
        return None

    candidates = []
    for out in rows:
        for into in credits[-out["amount_cents"]] if out["amount_cents"] < 0 else ():
            gap = abs(day[out["id"]] - day[into["id"]])
            if gap <= days and out["account_id"] != into["account_id"]:
                rank = halves(out, into, gap)
                if rank is not None:
                    named = names(out, into) or names(into, out)
                    candidates.append((not named, rank, gap, out["id"], into["id"], out, into))
    pairs, used = [], set()
    for *_, out, into in sorted(candidates, key=lambda c: c[:5]):
        if out["id"] in used or into["id"] in used:
            continue
        used.update((out["id"], into["id"]))
        flow = next((r["flow"] for r in (out, into) if r["flow"] not in COUNTED), "own_transfer")
        for r in (out, into):
            if r["flow"] in COUNTED:
                r["flow"] = flow
        pairs.append((out["id"], into["id"]))
    return pairs
