"""Calls to Plaid, and the encrypted file the bank tokens live in.

Bank sync is off until three environment variables are set: PLAID_CLIENT_ID and PLAID_SECRET (your own Plaid keys) and
PLAID_TOKEN_KEY (a key you generate, which encrypts the access tokens on disk). PLAID_ENV picks sandbox or production,
and is the only thing that decides which Plaid server is called. Keys and tokens are never logged, never put in an error
message and never returned by the API.
"""
from __future__ import annotations

import json
import logging
import os
import random
import tempfile
import time
from pathlib import Path

import httpx
from cryptography.fernet import Fernet, InvalidToken

from engine import config

log = logging.getLogger(__name__)

HOSTS = {"sandbox": "https://sandbox.plaid.com", "production": "https://production.plaid.com"}
COUNTRIES = ["CA"]
DAYS_OF_HISTORY = 730    # fixed when a bank is first linked
ATTEMPTS = 4
RETRY = {"INSTITUTION_DOWN", "INSTITUTION_NOT_RESPONDING", "INTERNAL_SERVER_ERROR", "PLANNED_MAINTENANCE"}
transport: httpx.BaseTransport | None = None   # the tests put a pretend Plaid here
sleep = time.sleep


class PlaidError(RuntimeError):
    def __init__(self, message: str, code: str = "", status: int = 502):
        super().__init__(message)
        self.code, self.status = code, status


def environment() -> str:
    return os.environ.get("PLAID_ENV", "").strip().lower() or "sandbox"


def why_off() -> str | None:
    """None when bank sync is configured, else what is missing (names only)."""
    missing = [n for n in ("PLAID_CLIENT_ID", "PLAID_SECRET", "PLAID_TOKEN_KEY") if not os.environ.get(n, "").strip()]
    if missing:
        return f"Not set: {', '.join(missing)}"
    if environment() not in HOSTS:
        return "PLAID_ENV must be sandbox or production"
    try:
        Fernet(os.environ["PLAID_TOKEN_KEY"].strip())
    except ValueError:
        return "PLAID_TOKEN_KEY is not a valid key"
    return None


def call(path: str, body: dict, *, retry: bool = True) -> dict:
    """POST to Plaid. Passing problems are retried with a growing, jittered, capped wait; the rest raise PlaidError."""
    reason = why_off()
    if reason:
        raise PlaidError(reason, "NOT_CONFIGURED", 503)
    sent = {"client_id": os.environ["PLAID_CLIENT_ID"].strip(), "secret": os.environ["PLAID_SECRET"].strip(), **body}
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with httpx.Client(base_url=HOSTS[environment()], timeout=60, transport=transport) as http:
                r = http.post(path, json=sent)
            data = r.json() if r.content else {}
        except (httpx.HTTPError, ValueError) as e:
            data, r = {"error_code": "NETWORK_ERROR", "error_message": type(e).__name__}, None
        data = data if isinstance(data, dict) else {}
        code = data.get("error_code") or ("" if r is not None and r.status_code == 200 else "UNKNOWN")
        log.info("plaid %s %s request_id=%s", path, code or "ok", data.get("request_id"))
        if not code:
            return data
        passing = code in RETRY | {"NETWORK_ERROR"} or data.get("error_type") == "RATE_LIMIT_EXCEEDED"
        if retry and passing and attempt < ATTEMPTS:
            sleep(min(8, 2 ** (attempt - 1)) * random.uniform(0.5, 1))
            continue
        raise PlaidError(data.get("display_message") or f"The bank connection reported {code}", code)
    raise AssertionError("unreachable")


# --- tokens -------------------------------------------------------------------------------------
def token_file() -> Path:
    return config.db_path().with_name("plaid_tokens.enc")


def tokens() -> dict[str, str]:
    """{item id: access token}, decrypted in memory only."""
    try:
        return json.loads(Fernet(os.environ["PLAID_TOKEN_KEY"].strip()).decrypt(token_file().read_bytes()))
    except FileNotFoundError:
        return {}
    except (InvalidToken, ValueError):
        raise PlaidError("The saved bank tokens cannot be read with this PLAID_TOKEN_KEY", "BAD_TOKEN_KEY", 503) from None


def save_token(item_id: str, token: str | None) -> None:
    """Add, replace or (None) forget a token. The file is replaced whole, readable by its owner only."""
    data = tokens()
    data.pop(item_id, None)
    if token:
        data[item_id] = token
    path = token_file()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent)   # mkstemp creates the file with mode 0600
    with os.fdopen(fd, "wb") as fh:
        fh.write(Fernet(os.environ["PLAID_TOKEN_KEY"].strip()).encrypt(json.dumps(data).encode()))
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, path)
