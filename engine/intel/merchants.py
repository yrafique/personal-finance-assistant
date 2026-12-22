"""Merchant names and the built-in keyword rules.

The rules hold well-known chains and generic words only. Anything personal (your landlord, your dentist, what an
ambiguous payment means to you) belongs in the ``rules`` and ``merchant_aliases`` tables of your own ledger.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass
from functools import lru_cache

_CANONICAL = tuple((re.compile(rx), name) for rx, name in (
    (r"UBER\s*\*?\s*EATS|UBEREATS", "UBER EATS"), (r"UBER\s*\*?\s*TRIP", "UBER"), (r"AMZN|AMAZON", "AMAZON"),
    (r"NETFLIX", "NETFLIX"), (r"SPOTIFY", "SPOTIFY"), (r"APPLE\.COM", "APPLE"), (r"TIM\s*HORTON", "TIM HORTONS"),
    (r"STARBUCKS", "STARBUCKS"), (r"MCDONALD", "MCDONALDS"), (r"SHOPPERS\s*DRUG", "SHOPPERS DRUG MART"),
    (r"PETRO-?\s*CANADA", "PETRO-CANADA"),
))
_BANK_PREFIX = re.compile(
    r"^(?:POINT\s*OF\s*SALE\s*PURCHASE|POS\s*PURCHASE|MISCELLANEOUS\s*PAYMENT|BILL\s*PAYMENT|PRE-?AUTHORIZED\s*DEBIT|"
    r"INTERAC\s*PURCHASE|VISA\s*DEBIT|RECURRING|PAYROLL\s*DEPOSIT|SQ\s*\*|TST\s*\*|SP\s*\*|PAYPAL\s*\*)\s*-?\s*")
_TAIL_NOISE = re.compile(
    r"(\s+#?\d[\w-]*|\s+(?:ON|QC|BC|AB|MB|SK|NS|NB|NL|PE|CA|CAN|USA|US)\b|\s+WWW\.?\S*|\s+\S+\.(?:COM|CA|NET)\S*)+$")
_CITY = re.compile(r"\s+(?:CALGARY|EDMONTON|HALIFAX|MONTREAL|OTTAWA|QUEBEC|REGINA|TORONTO|VANCOUVER|VICTORIA|WINNIPEG)$")


# "(Apple Pay)" says how a card was used, not what was bought.
_WALLET = re.compile(r"\s*\((?:APPLE|GOOGLE|SAMSUNG)(?:\s*PAY)?\)?\s*$", re.I)


def spaced(text: str | None) -> str:
    """Uppercase words separated by single spaces, padded: 'Uber* Eats' -> ' UBER EATS '."""
    return " " + re.sub(r"[^A-Z0-9&]+", " ", (text or "").upper()).strip() + " "


def squash(text: str | None) -> str:
    """Uppercase letters and digits only: 'Best Buy' -> 'BESTBUY'."""
    return re.sub(r"[^A-Z0-9]", "", (text or "").upper())


@lru_cache(maxsize=4096)
def normalize_merchant(description: str) -> str:
    """Best-effort merchant name: bank wording, store numbers, province and city removed."""
    raw = _WALLET.sub("", description).upper().strip()
    for rx, name in _CANONICAL:
        if rx.search(raw):
            return name
    s = re.sub(r"\s{2,}", " ", re.sub(r"[*#]+", " ", _BANK_PREFIX.sub("", raw))).strip()
    prev = None
    while prev != s:
        prev = s
        s = _CITY.sub("", _TAIL_NOISE.sub("", s)).strip(" -")
    return s[:40] or raw[:40]


@dataclass(frozen=True)
class BuiltinRule:
    name: str
    category: str
    keywords: tuple[tuple[str, bool, str], ...]   # (spaced form, whole word only, squashed form)
    sign: str | None = None                       # 'out', 'in' or None (either)
    confidence: float = 0.9
    exclude: tuple[tuple[str, bool, str], ...] = ()


def _kw(k: str) -> tuple[str, bool, str]:
    # A trailing space means "whole word only": 'PHO ' must not match 'PHONE'.
    return spaced(k).rstrip(), k.endswith(" "), squash(k)


def _hit(kw: tuple[str, bool, str], sp: str, sq: str) -> bool:
    """Word-prefix match; text whose spaces were lost in a PDF is matched squashed, for keywords of 7+ letters."""
    form, whole, squashed = kw
    if (form + " ") in sp if whole else form in sp:
        return True
    return not whole and len(squashed) >= 7 and squashed in sq


def _r(name, category, keywords, sign=None, conf=0.9, exclude=()):
    return BuiltinRule(name, category, tuple(map(_kw, keywords)), sign, conf, tuple(map(_kw, exclude)))


# Top to bottom, first match wins.
BUILTIN_RULES: tuple[BuiltinRule, ...] = (
    _r("payroll", "Income", ["PAYROLL", "PAY DEP", "SALARY"], "in", 0.95),
    _r("gov_benefit", "Income", ["GST CREDIT", "TAX REFUND", "CANADA CHILD BENEFIT"], "in"),
    _r("interest_earned", "Income", ["INTEREST PAID", "INTEREST EARNED", "SAVINGS INTEREST"], "in", 0.95),
    _r("student_loan", "Loan Payment", ["STUDENT LOAN", "LOAN PAYMENT"], "out"),
    _r("interest", "Interest", ["INTEREST "], "out", 0.95),
    _r("bank_fees", "Bank Fees", ["MONTHLY FEE", "SERVICE CHARGE", "NSF ", "OVERDRAFT FEE", "ANNUAL FEE", "ABM FEE",
                                  "INTERAC ABM FEE", "E-TRANSFER FEE", "FOREIGN TRANSACTION FEE"], "out"),
    _r("cash", "Cash", ["ATM WITHDRAWAL", "ABM WITHDRAWAL", "CASH WITHDRAWAL"], "out"),
    _r("rent", "Rent", ["RENT PAYMENT", "PROPERTY MANAGEMENT", "PROPERTY MGMT"], "out"),
    _r("food_delivery", "Food Delivery", ["UBER EATS", "SKIPTHEDISHES", "DOORDASH"], conf=0.97),
    _r("rideshare", "Rideshare & Car Share", ["UBER TRIP", "LYFT", "ZIPCAR", "COMMUNAUTO"], conf=0.93),
    _r("streaming", "Subscriptions", ["NETFLIX", "SPOTIFY", "DISNEY PLUS", "CRAVE", "PRIME VIDEO", "APPLE.COM/BILL",
                                      "PATREON"], conf=0.95),
    _r("software", "Software", ["ANTHROPIC", "CLAUDE.AI", "OPENAI", "CHATGPT", "GITHUB", "MICROSOFT", "DROPBOX", "ADOBE"]),
    # Whole words: 'BELL TOWER GRILL' or 'ROGERS ARENA' is not a phone bill.
    _r("phone_internet", "Phone & Internet", ["ROGERS ", "TELUS ", "BELL CANADA", "BELL MOBILITY", "KOODO ", "FIDO ",
                                              "FREEDOM MOBILE", "PUBLIC MOBILE", "VIRGIN PLUS"],
       exclude=["ARENA", "CENTRE", "CENTER", "PLACE", "STADIUM"]),
    _r("utilities", "Utilities", ["HYDRO", "ENBRIDGE", "WATER UTILITY"], conf=0.92),
    _r("insurance", "Insurance", ["INSURANCE", "ASSURANCE"], conf=0.85),
    _r("groceries", "Groceries", ["LOBLAWS", "FOOD BASICS", "NO FRILLS", "SOBEYS", "FRESHCO", "METRO ",
                                  "COSTCO WHOLESALE", "SUPERMARKET", "SUPERSTORE", "GROCER"]),
    _r("coffee", "Coffee", ["STARBUCKS", "TIM HORTONS", "SECOND CUP", "COFFEE", "CAFE ", "ESPRESSO"]),
    _r("dining", "Dining Out", ["MCDONALD", "A&W ", "SUBWAY ", "WENDYS", "BURGER", "PIZZA", "SHAWARMA", "SUSHI",
                                "RESTAURANT", "BISTRO", "GRILL", "TACO", "PHO ", "RAMEN", "DINER"], conf=0.85),
    _r("alcohol", "Alcohol", ["LCBO", "BC LIQUOR", "SAQ ", "BEER STORE"]),
    _r("gas", "Gas", ["PETRO-CANADA", "ESSO", "SHELL ", "ULTRAMAR", "HUSKY", "GAS STATION"], conf=0.88),
    _r("parking", "Parking", ["PARKING", "PAYBYPHONE", "IMPARK", "GREEN P "]),
    _r("transit", "Transit", ["PRESTO ", "TRANSLINK", "STM ", "TTC ", "GO TRANSIT", "TRANSIT "]),
    _r("pharmacy", "Pharmacy", ["SHOPPERS DRUG", "REXALL", "PHARMA", "JEAN COUTU", "DRUG MART"], conf=0.85),
    _r("health", "Health", ["DENTAL", "DENTIST", "CLINIC", "PHYSIO", "OPTOM", "HOSPITAL", "MEDICAL"], conf=0.85),
    _r("fitness", "Fitness", ["GOODLIFE", "FITNESS", "GYM ", "YMCA", "YOGA"], conf=0.88),
    _r("personal_care", "Personal Care", ["BARBER", "HAIR SALON"], conf=0.85),
    _r("electronics", "Electronics", ["BEST BUY", "APPLE STORE", "CANADA COMPUTERS"]),
    _r("online_shopping", "Online Shopping", ["AMAZON", "AMZN", "EBAY", "ETSY"]),
    _r("home", "Home", ["IKEA", "HOME DEPOT", "CANADIAN TIRE", "RONA ", "HARDWARE"], conf=0.85),
    _r("clothing", "Clothing", ["UNIQLO", "H&M ", "ZARA", "WINNERS", "OLD NAVY"], conf=0.85),
    _r("retail", "Shopping", ["WALMART", "DOLLARAMA", "STAPLES"], conf=0.85),
    _r("travel", "Travel", ["AIRBNB", "HOTEL", "AIR CANADA", "WESTJET", "VIA RAIL", "EXPEDIA"]),
    _r("entertainment", "Entertainment", ["CINEPLEX", "CINEMA", "TICKETMASTER", "THEATRE", "MUSEUM"], conf=0.88),
    _r("taxes", "Taxes & Government", ["CANADA REVENUE", "PASSPORT CANADA"], conf=0.85),
    _r("education", "Education", ["UNIVERSITY", "COLLEGE", "COURSERA", "TUITION"], "out", 0.8),
    _r("charity", "Gifts & Charity", ["DONATION", "CHARITY", "RED CROSS", "UNICEF"], conf=0.88),
)

ETRANSFER = re.compile(r"E-?\s?TRANSFER|E-?TRF|E-?TFR|\bEMT\b", re.I)


def owner_names() -> tuple[str, ...]:
    """LEDGER_OWNER_NAMES (comma separated): an e-transfer naming you is a transfer between your own accounts.
    The names are also always redacted before anything goes to Claude."""
    return tuple(n.strip() for n in os.environ.get("LEDGER_OWNER_NAMES", "").split(",") if len(n.strip()) >= 3)


def names_owner(description: str) -> bool:
    return bool(ETRANSFER.search(description)) and any(squash(n) in squash(description) for n in owner_names())


def match_builtin(description: str, amount_cents: int) -> BuiltinRule | None:
    description = _WALLET.sub("", description)
    sp, sq = spaced(description), squash(description)
    sign = "out" if amount_cents < 0 else "in"
    for rule in BUILTIN_RULES:
        if rule.sign not in (None, sign) or any(_hit(e, sp, sq) for e in rule.exclude):
            continue
        if any(_hit(k, sp, sq) for k in rule.keywords):
            return rule
    return None
