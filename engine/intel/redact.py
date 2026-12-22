"""Redaction for everything sent to Claude.

Allowed out: merchant names, amounts, dates, categories.
Never sent: account numbers / ids, card masks, long digit runs, emails, phone numbers, personal names
(e-transfer counterparties and configured terms) and street addresses / postal codes.

Use ``redact_text`` for free text and ``redact_value`` / ``redact_rows`` for structured data. Integers
and floats are left alone (they are amounts and counts) unless they sit under a sensitive key.
"""
from __future__ import annotations

import hashlib
import os
import re
from collections.abc import Iterable
from functools import lru_cache
from typing import Any

from engine import config

# Keys whose values are never sent. account-like ids are replaced by a stable pseudonym, the rest
# are dropped to a placeholder.
PSEUDONYM_KEYS = frozenset({"account_id", "acct_id", "account"})
SENSITIVE_KEY_RE = re.compile(
    r"(^|_)(mask|account_?number|acct_?num|iban|routing|transit|institution_number|card_?number|"
    r"holder|owner|full_?name|first_?name|last_?name|name|official_name|address|street|postal|zip|"
    r"email|phone|access_token|token|secret|password|ssn|sin)($|_)",
    re.I,
)

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE = re.compile(
    r"(?<![\w$.])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\w.])"
    r"|(?<![\w$.])(?:\+?1)?[2-9]\d{2}[2-9]\d{6}(?!\d)"
)
_MASK = re.compile(
    r"(?:[*xX•#]{2,}[\s-]?\d{2,6})"
    r"|(?:\b(?:ending(?:\s+in)?|last\s*4|acct|account|a/c|card|chq|chequing|savings|no\.?)\s*[:#]?\s*\d{3,})",
    re.I,
)
_ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
# Grouped digits (cards, account numbers like 12345-678 9012): >= 7 digits joined by spaces/dashes.
_GROUPED_DIGITS = re.compile(r"(?<![\d$.])\d(?:[ -]?\d){6,}(?![\d])")
# Plain runs of 5+ digits that are not a decimal amount (12345.67) or a dollar figure.
_DIGIT_RUN = re.compile(r"(?<![\d$.,])\d{5,}(?!\d|\.\d{2}\b|,\d{3})")
_POSTAL_CA = re.compile(r"\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b", re.I)
_STREET = re.compile(
    r"\b\d{1,6}[A-Za-z]?\s+(?:[A-Za-z][A-Za-z'.-]*\s+){1,4}"
    r"(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|crt|court|cres|crescent|lane|ln|way|"
    r"pl|place|terr?|terrace|pkwy|parkway|hwy|highway|cir|circle)\b\.?",
    re.I,
)
# E-transfer counterparties are people: keep the verb, drop the name.
_TRANSFER_NAME = re.compile(
    r"(?P<verb>\b(?:(?:INTERAC\s+)?(?:E-?\s?TRANSFER|E-?TRF|E-?TFR|EMT)\s*(?:SENT|RECEIVED|AUTODEPOSIT|DEPOSIT)?\s*[-:]?\s*"
    r"(?:(?:TO|FROM)\b)?|(?:TRANSFER|SEND\s+MONEY|REQUEST\s+MONEY)\s*[-:]?\s*(?:TO|FROM)\b)\s*:?\s*)"
    r"(?P<name>[A-Za-z][A-Za-z'.]*(?:[ -][A-Za-z][A-Za-z'.]*){0,3})",
    re.I,
)
# Words that look like a counterparty but are ours (accounts, products): not personal names.
_NOT_A_NAME = re.compile(
    r"^(?:SAVINGS|CHEQUING|CHECKING|TFSA|RRSP|FHSA|RESP|VISA|AMEX|MASTERCARD|CREDIT|CARD|ACCOUNT|"
    r"INVESTMENT|BROKERAGE|LOC|LINE)\b",
    re.I,
)

PLACEHOLDERS = ("[EMAIL]", "[PHONE]", "[MASK]", "[NUM]", "[NAME]", "[ADDRESS]", "[POSTAL]", "[REDACTED]")


def _salt() -> str:
    return os.environ.get("LEDGER_REDACT_SALT", "ledger")


def account_ref(value: Any) -> str | None:
    """Stable, non-reversible pseudonym for an account id (e.g. ``acct_3fa2c1``)."""
    if value is None or value == "":
        return None
    digest = hashlib.sha256(f"{_salt()}|{value}".encode()).hexdigest()
    return f"acct_{digest[:6]}"


@lru_cache(maxsize=1)
def _configured_terms_cached(env_val: str, file_mtime: float) -> tuple[str, ...]:
    terms: list[str] = [t.strip() for t in env_val.split(",") if t.strip()]
    f = config.db_path().with_name("redact_terms.txt")
    if file_mtime and f.exists():
        terms += [ln.strip() for ln in f.read_text().splitlines() if ln.strip() and not ln.startswith("#")]
    return tuple(sorted({t for t in terms if len(t) >= 3}, key=len, reverse=True))


def configured_terms() -> tuple[str, ...]:
    """Owner-supplied names/addresses to always strip: LEDGER_REDACT_TERMS and
    LEDGER_OWNER_NAMES (comma separated) and the optional file .ledger/redact_terms.txt (one per line)."""
    f = config.db_path().with_name("redact_terms.txt")
    mtime = f.stat().st_mtime if f.exists() else 0.0
    env_val = ",".join(filter(None, (os.environ.get("LEDGER_REDACT_TERMS", ""),
                                     os.environ.get("LEDGER_OWNER_NAMES", ""))))
    return _configured_terms_cached(env_val, mtime)


def _term_pattern(term: str) -> re.Pattern:
    # Match the term with any spacing (statements often squash "JOHN SMITH" into "JOHNSMITH").
    letters = [re.escape(ch) for ch in term if not ch.isspace()]
    return re.compile(r"[\s.-]*".join(letters), re.I)


def _transfer_sub(m: re.Match) -> str:
    name = m.group("name")
    if _NOT_A_NAME.match(name):
        return m.group(0)
    return f"{m.group('verb')}[NAME]"


def redact_text(text: Any) -> Any:
    """Redact one free-text value. Non-strings are returned unchanged."""
    if not isinstance(text, str) or not text:
        return text
    out = text
    for term in configured_terms():
        out = _term_pattern(term).sub("[NAME]", out)
    out = _EMAIL.sub("[EMAIL]", out)
    out = _STREET.sub("[ADDRESS]", out)
    out = _POSTAL_CA.sub("[POSTAL]", out)
    out = _MASK.sub("[MASK]", out)
    # Protect ISO dates from the digit rules, then restore them.
    dates: list[str] = []

    def _keep_date(m: re.Match) -> str:
        dates.append(m.group(0))
        return f"\x00{len(dates) - 1}\x00"

    out = _ISO_DATE.sub(_keep_date, out)
    out = _PHONE.sub("[PHONE]", out)
    out = _GROUPED_DIGITS.sub("[NUM]", out)
    out = _DIGIT_RUN.sub("[NUM]", out)
    out = re.sub(r"\x00(\d+)\x00", lambda m: dates[int(m.group(1))], out)
    out = _TRANSFER_NAME.sub(_transfer_sub, out)
    return out


def is_sensitive_key(key: str) -> bool:
    k = str(key)
    return k.lower() in PSEUDONYM_KEYS or bool(SENSITIVE_KEY_RE.search(k))


def redact_value(value: Any, key: str | None = None) -> Any:
    """Recursively redact a JSON-like value. Sensitive keys are pseudonymised or blanked."""
    if key is not None:
        lk = str(key).lower()
        if lk in PSEUDONYM_KEYS:
            return account_ref(value)
        if SENSITIVE_KEY_RE.search(lk):
            return None if value is None else "[REDACTED]"
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            nk = "account_ref" if str(k).lower() in PSEUDONYM_KEYS else k
            out[nk] = redact_value(v, k)
        return out
    if isinstance(value, (list, tuple)):
        return [redact_value(v) for v in value]
    return value


def redact_rows(columns: list[str], rows: Iterable[Iterable[Any]]) -> tuple[list[str], list[list[Any]]]:
    """Redact a SQL result set. Returns (columns, rows) with sensitive columns renamed/masked."""
    cols = ["account_ref" if c.lower() in PSEUDONYM_KEYS else c for c in columns]
    out_rows = [[redact_value(v, c) for c, v in zip(columns, row)] for row in rows]
    return cols, out_rows


def find_leaks(text: str) -> list[str]:
    """Patterns that should never appear in outbound text. Used by tests and as a final assert."""
    leaks = []
    probe = _ISO_DATE.sub("", text)
    for name, rx in (("email", _EMAIL), ("phone", _PHONE), ("mask", _MASK),
                     ("digits", _GROUPED_DIGITS), ("digit_run", _DIGIT_RUN), ("postal", _POSTAL_CA)):
        for m in rx.finditer(probe):
            leaks.append(f"{name}:{m.group(0)}")
    for term in configured_terms():
        if _term_pattern(term).search(text):
            leaks.append(f"term:{term}")
    return leaks
