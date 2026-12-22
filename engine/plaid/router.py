"""Bank sync routes. Answers never contain a key or an access token."""
from __future__ import annotations

from collections.abc import Iterator

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from engine.ledger import connect

from . import service
from .client import PlaidError

router = APIRouter(prefix="/api/plaid")


class LinkIn(BaseModel):
    item_id: str | None = None


class LinkedAccount(BaseModel):
    mask: str | None = None
    subtype: str | None = None


class ExchangeIn(BaseModel):
    public_token: str = Field(..., max_length=500)
    institution_id: str | None = Field(None, max_length=100)
    accounts: list[LinkedAccount] = []


class SyncIn(BaseModel):
    item_id: str | None = None


class ChoiceIn(BaseModel):
    choice: str = Field(..., max_length=200)


def db() -> Iterator:
    try:
        with connect() as conn:
            yield conn
    except PlaidError as e:
        raise HTTPException(e.status, str(e)) from None


@router.get("")
def status(conn=Depends(db)):
    out = service.status(conn)
    for i in out["items"]:
        for a in i["accounts"]:
            if not a["mapped_to"] and not a["ignored"]:
                a["choices"] = service.candidates(conn, i, a["type"])
    return out


@router.post("/link_token")
def link_token(body: LinkIn, conn=Depends(db)):
    return {"link_token": service.link_token(conn, body.item_id)}


@router.post("/exchange")
def exchange(body: ExchangeIn, conn=Depends(db)):
    return {"item_id": service.exchange(conn, body.public_token, body.institution_id, [a.model_dump() for a in body.accounts])}


@router.post("/accounts/{account_id}")
def choose(account_id: str, body: ChoiceIn, conn=Depends(db)):
    service.choose_account(conn, account_id, body.choice)
    return service.status(conn)


@router.post("/sync")
def sync(body: SyncIn, conn=Depends(db)):
    return service.sync(conn, body.item_id)


@router.delete("/items/{item_id}")
def disconnect(item_id: str, conn=Depends(db)):
    service.disconnect(conn, item_id)
    return {"ok": True}
