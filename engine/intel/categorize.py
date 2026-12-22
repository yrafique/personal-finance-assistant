"""Categorization cascade: the first confident answer wins, and every answer says where it came from.

  1. correction  the owner's own label (never overwritten)
  2. rule        the owner's rules table, then the row's flow (a card payment is a card payment), then the built-in
                 keyword rules, then the purchase a refund gives back
  3. alias       the majority label of the same merchant's history. An e-transfer to a person is then named as one
                 and left for review: only the owner knows what it paid for
  4. embedding   nearest labelled merchant name, with a small local model (skipped when it is not installed)
  5. local_llm   a local LLM's suggestion; recorded below the review threshold, so a person still confirms it
  6. claude      redacted, batched, and only with LEDGER_ENABLE_CLAUDE=1
  7. review      nothing was confident: the row waits for the owner

Each decision is stored in ``categorizations`` with its method, confidence and model; history is kept. The importer
owns ``transactions.flow``: a category that does not fit the row's flow is refused, so no model can turn a transfer
into spending.
"""
from __future__ import annotations

import argparse
import json
import logging
import re
import sys
import time
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date

from engine import config as paths
from engine.ledger.db import connect, set_categorization

from . import config, llm, local_models
from .merchants import BUILTIN_RULES, ETRANSFER, match_builtin, normalize_merchant, squash
from .redact import redact_text

log = logging.getLogger(__name__)

LOCKED_METHODS = ("manual", "correction")
METHODS = ("correction", "rule", "alias", "embedding", "local_llm", "claude", "review")
REVIEW_THRESHOLD = 0.70
LOCAL_LLM_ACCEPT = 0.90        # self-reported confidence needed to keep a local suggestion
LOCAL_LLM_CONFIDENCE = 0.60    # recorded confidence: small models claim 0.9 far more often than they earn it
BUILTIN_PREFIX = "builtin:"
PERSON_CONFIDENCE = 0.65       # below the review threshold on purpose


@dataclass
class Txn:
    id: str
    posted_date: str
    amount_cents: int
    description: str
    flow: str
    merchant: str
    account_id: str = ""

    @property
    def outgoing(self) -> bool:
        return self.amount_cents < 0


@dataclass(frozen=True)
class Decision:
    txn_id: str
    category: str | None       # None clears a label that no longer holds
    method: str
    confidence: float
    model: str | None


@dataclass
class Result:
    processed: int = 0
    decisions: dict[str, Decision] = field(default_factory=dict)
    review: list[str] = field(default_factory=list)
    skipped: dict[str, str] = field(default_factory=dict)
    trace: dict[str, list[str]] = field(default_factory=dict)

    def summary(self) -> dict:
        by = Counter(d.method for d in self.decisions.values() if d.txn_id not in set(self.review))
        by["review"] = len(self.review)
        return {"processed": self.processed, "by_method": {m: by[m] for m in METHODS}, "skipped_steps": self.skipped}


# --- merchants and rules ------------------------------------------------------------------------
def load_aliases(conn) -> list[tuple[str, str]]:
    return [(squash(r[0]), r[1]) for r in
            conn.execute("SELECT raw_pattern, merchant FROM merchant_aliases ORDER BY length(raw_pattern) DESC")]


def merchant_of(description: str, aliases: list[tuple[str, str]]) -> str:
    text = squash(description)
    return next((name for pattern, name in aliases if pattern and pattern in text), None) or \
        normalize_merchant(description)


def owner_rule_matches(description: str, pattern: str, match_type: str) -> bool:
    d, p = description.upper(), pattern.upper()
    if match_type == "regex":
        try:
            return bool(re.search(pattern, description, re.I))
        except re.error:
            log.warning("a rule has an invalid regular expression; ignored")
            return False
    if match_type == "exact":
        return d == p
    if match_type == "prefix":
        return d.startswith(p)
    return p in d or (len(squash(p)) >= 4 and squash(p) in squash(d))


# --- model prompts ------------------------------------------------------------------------------
def system_prompt() -> str:
    lines = [
        "You categorize bank and credit-card transactions for one person in Canada. For each input transaction return "
        "its category, from the fixed list, and your confidence between 0 and 1. Use confidence below 0.6 when you are "
        "guessing: those go to a human, which is better than a wrong label.",
        "Input fields: i (echo it back), date, amount (dollars, negative = money out), merchant, description (bank "
        "text with personal details removed), flow (what kind of movement it is; always correct).",
        "For flow spend or refund use a spend category. A refund keeps the merchant's category.",
        "Spend categories: " + ", ".join(config.SPEND_CATEGORIES) + ".",
        "Other categories: " + ", ".join(config.FLOW_FOR_CATEGORY) + ".",
        "Examples of the conventions in use:",
        *[f"- {', '.join(k[0].strip() for k in r.keywords[:4])} -> {r.category}" for r in BUILTIN_RULES],
        'Reply with only one JSON object: {"results": [{"i": <index>, "category": "<category>", "confidence": <0..1>}]}',
    ]
    return "\n".join(lines)


def payload(batch: list[Txn]) -> str:
    """Exactly what a model is sent for a batch, every text field redacted."""
    return json.dumps({"transactions": [
        {"i": i, "date": t.posted_date, "amount": f"{t.amount_cents / 100:.2f}", "merchant": redact_text(t.merchant),
         "description": redact_text(t.description), "flow": t.flow} for i, t in enumerate(batch)]}, ensure_ascii=False)


def parse_answers(items, batch: list[Txn]) -> dict[str, tuple[str, float]]:
    out = {}
    for item in items if isinstance(items, list) else []:
        i = item.get("i") if isinstance(item, dict) else None
        if isinstance(i, int) and 0 <= i < len(batch) and item.get("category") in config.CATEGORIES:
            try:
                out[batch[i].id] = (item["category"], min(1.0, max(0.0, float(item.get("confidence") or 0))))
            except (TypeError, ValueError):
                continue
    return out


def ask_claude(batch: list[Txn], client=None) -> dict[str, tuple[str, float]]:
    """One batched call: the Messages API with an API key (or an injected client), else the Agent SDK."""
    if client is None and llm.auth_mode() == "subscription":
        reply = llm.agent_complete(model=config.CLAUDE_CATEGORIZE_MODEL, system=system_prompt(), prompt=payload(batch),
                                   effort="low", timeout=config.CLAUDE_BATCH_TIMEOUT_S)
        text, stop = reply.text, reply.stop_reason
    else:
        resp = (client or llm.get_client()).messages.create(
            model=config.CLAUDE_CATEGORIZE_MODEL, max_tokens=8000, timeout=config.CLAUDE_BATCH_TIMEOUT_S,
            system=[{"type": "text", "text": system_prompt(), "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": payload(batch)}])
        text, stop = llm.text_of(resp), resp.stop_reason
    if stop in ("refusal", "max_tokens"):
        log.warning("claude categorize stopped: %s", stop)
        return {}
    return parse_answers(llm.parse_json_object(text).get("results"), batch)


# --- the cascade --------------------------------------------------------------------------------
class Cascade:
    def __init__(self, conn, *, use_local=True, use_claude=True, claude_client=None, trace_ids: Iterable[str] = ()):
        self.conn = conn
        self.use_local, self.use_claude, self.client = use_local, use_claude, claude_client
        self.result = Result(trace={i: [] for i in trace_ids})
        self.labels: dict[str, tuple[str, float, str]] = {}   # txn -> (category, confidence, method)

    def _say(self, t: Txn, msg: str) -> None:
        if t.id in self.result.trace:
            self.result.trace[t.id].append(msg)

    def _decide(self, t: Txn, category: str, method: str, confidence: float, model: str | None) -> bool:
        """Record an answer. False, with nothing recorded, when it does not fit the row."""
        if not config.fits_flow(category, t.flow):
            self._say(t, f"{method}: {category} refused, it does not fit flow {t.flow}")
            return False
        if category == "Rent" and method not in ("rule", "correction") and ETRANSFER.search(t.description):
            self._say(t, f"{method}: Rent refused, an e-transfer goes to a person only the owner knows")
            return False
        self.result.decisions[t.id] = Decision(t.id, category, method, round(confidence, 3), model)
        self.labels[t.id] = (category, confidence, method)
        self._say(t, f"{method}: {category} at {confidence:.2f} ({model})")
        return True

    def run(self, limit: int | None = None) -> Result:
        conn, aliases = self.conn, load_aliases(self.conn)
        txns = {r["id"]: Txn(r["id"], r["posted_date"], r["amount_cents"], r["description_raw"], r["flow"],
                             merchant_of(r["description_raw"], aliases), r["account_id"])
                for r in conn.execute("SELECT * FROM transactions WHERE is_stale = 0 AND source != 'loan' ORDER BY posted_date DESC, id")}
        current = {r["txn_id"]: r for r in conn.execute("SELECT * FROM categorizations WHERE is_current = 1")}
        rules = conn.execute("SELECT * FROM rules ORDER BY priority DESC, id").fetchall()

        for r in conn.execute("SELECT txn_id, category FROM corrections WHERE category IS NOT NULL"):
            t, cur = txns.get(r["txn_id"]), current.get(r["txn_id"])
            if t:
                self.labels[t.id] = (r["category"], 1.0, "correction")
                if not (cur and cur["method"] in LOCKED_METHODS and cur["category"] == r["category"]):
                    self.result.decisions[t.id] = Decision(t.id, r["category"], "correction", 1.0, "owner")
        locked = set(self.labels)

        pending = []
        for t in txns.values():
            if t.id in locked or self._rule_step(t, rules):
                continue
            cur = current.get(t.id)
            if cur and cur["category"] and cur["method"] not in ("rule", *LOCKED_METHODS) \
                    and cur["confidence"] >= REVIEW_THRESHOLD and config.fits_flow(cur["category"], t.flow):
                self.labels[t.id] = (cur["category"], cur["confidence"], cur["method"])
                continue
            pending.append(t)
        pending = pending[:limit]
        self.result.processed = len(txns) - len(locked)

        for step in (self._refund_step, self._alias_step, self._person_step, self._embedding_step, self._local_llm_step, self._claude_step):
            pending = step(pending, txns)
        for t in pending:
            self.result.review.append(t.id)
            cur = current.get(t.id)
            if t.id not in self.result.decisions and cur and cur["category"] and \
                    (cur["method"] == "rule" or not config.fits_flow(cur["category"], t.flow)):
                self.result.decisions[t.id] = Decision(t.id, None, "rule", 0.0, "cleared")  # its rule is gone
            self._say(t, "review: waiting for the owner")
        return self.result

    def _rule_step(self, t: Txn, rules) -> bool:
        for r in rules:
            if owner_rule_matches(t.description, r["pattern"], r["match_type"]):
                category = r["category"] or config.CATEGORY_FOR_FLOW.get(r["flow"])
                if category and self._decide(t, category, "rule", 0.99, f"owner-rule:{r['id']}"):
                    return True
        if t.flow not in ("spend", "refund", "income"):
            return self._decide(t, config.CATEGORY_FOR_FLOW[t.flow], "rule", 0.95, f"flow:{t.flow}")
        rule = match_builtin(t.description, t.amount_cents)
        if rule and self._decide(t, rule.category, "rule", rule.confidence, BUILTIN_PREFIX + rule.name):
            return True
        if t.flow == "income" and ETRANSFER.search(t.description):
            return self._decide(t, "Income", "rule", 0.75, "flow:income")
        self._say(t, "rule: no match")
        return False

    def _refund_step(self, pending: list[Txn], txns) -> list[Txn]:
        """A refund takes the category of the purchase it gives back: the same amount on the same account up to 30
        days earlier, the same merchant first."""
        charges = defaultdict(list)
        for t in txns.values():
            if t.flow == "spend" and t.id in self.labels:
                charges[(t.account_id, t.amount_cents)].append(t)
        rest = []
        for t in pending:
            day = date.fromisoformat(t.posted_date)
            near = sorted((c.merchant != t.merchant, (day - date.fromisoformat(c.posted_date)).days, c.id)
                          for c in charges[(t.account_id, -t.amount_cents)]) if t.flow == "refund" else ()
            original = next((i for _, gap, i in near if 0 <= gap <= 30), None)
            if not original or not self._decide(t, self.labels[original][0], "rule", 0.9, BUILTIN_PREFIX + "refund_of_charge"):
                rest.append(t)
        return rest

    def _person_step(self, pending: list[Txn], txns) -> list[Txn]:
        """An e-transfer to someone is spending, but only the owner knows on what: it is named and stays in review."""
        rest = []
        for t in pending:
            if t.flow == "spend" and ETRANSFER.search(t.description) and \
                    self._decide(t, "Transfers to people", "rule", PERSON_CONFIDENCE, BUILTIN_PREFIX + "etransfer_person"):
                self.result.review.append(t.id)
            else:
                rest.append(t)
        return rest

    def _alias_step(self, pending: list[Txn], txns) -> list[Txn]:
        votes: dict[tuple, Counter] = defaultdict(Counter)
        for tid, (category, _, _) in self.labels.items():
            votes[(txns[tid].merchant, txns[tid].outgoing)][category] += 1
        rest = []
        for t in pending:
            c = votes.get((t.merchant, t.outgoing))
            category, n = c.most_common(1)[0] if c else (None, 0)
            confidence = n / sum(c.values()) * min(1.0, 0.7 + 0.06 * n) if c else 0.0
            if n < 2 or confidence < config.ALIAS_MIN_CONFIDENCE or \
                    not self._decide(t, category, "alias", confidence, f"merchant:{t.merchant}"):
                self._say(t, f"alias: {n} agreeing labels for {t.merchant!r}, not enough")
                rest.append(t)
        return rest

    def _embedding_step(self, pending: list[Txn], txns) -> list[Txn]:
        pool = [tid for tid, (_, confidence, _) in self.labels.items() if confidence >= 0.75]
        if not pending or not pool:
            return pending
        emb = local_models.get_embedder() if self.use_local else None
        if emb is None:
            self.result.skipped["embedding"] = "disabled" if not self.use_local else "no local embedding model"
            return pending
        import numpy as np

        # shortcut: names are embedded again on every run, cache the vectors when that takes more than seconds.
        # The merchant alone: full bank descriptions share boilerplate that makes unrelated merchants look alike.
        names = sorted({txns[tid].merchant for tid in pool} | {t.merchant for t in pending})
        vectors = dict(zip(names, emb.embed(names)))
        pool_vectors = np.stack([vectors[txns[tid].merchant] for tid in pool])
        pool_out = np.array([txns[tid].outgoing for tid in pool])
        rest = []
        for t in pending:
            sims = np.where(pool_out == t.outgoing, pool_vectors @ vectors[t.merchant], -1.0)
            top = np.argsort(-sims)[:7]
            best = float(sims[top[0]])
            weights: Counter = Counter()
            for j in top:
                if sims[j] >= best - 0.04:
                    weights[self.labels[pool[j]][0]] += float(sims[j])
            category, w = weights.most_common(1)[0]
            share = w / sum(weights.values()) if best > 0 else 0.0
            # quantized vectors can score a hair above 1; the ledger requires 0 <= confidence <= 1
            if best < config.EMBED_MIN_SIMILARITY or share < 0.6 or \
                    not self._decide(t, category, "embedding", min(1.0, best * share), emb.name):
                self._say(t, f"embedding: best similarity {best:.2f}, not enough")
                rest.append(t)
        return rest

    def _local_llm_step(self, pending: list[Txn], txns) -> list[Txn]:
        if not pending:
            return pending
        model = local_models.get_local_llm() if self.use_local else None
        if model is None:
            self.result.skipped["local_llm"] = "disabled" if not self.use_local else "no local LLM"
            return pending
        started = time.monotonic()
        for i in range(0, len(pending), 8):
            if time.monotonic() - started > config.LOCAL_LLM_STEP_BUDGET_S:
                self.result.skipped["local_llm"] = f"stopped after {i} rows (time budget)"
                break
            batch = pending[i:i + 8]
            try:
                text = model.complete(system_prompt(), payload(batch), max_tokens=60 * len(batch),
                                      timeout=config.LOCAL_LLM_BATCH_TIMEOUT_S)
                answers = parse_answers(llm.parse_json_object(text).get("results"), batch)
            except Exception as e:  # an optional step never breaks the run
                log.warning("local LLM batch failed: %s", type(e).__name__)
                continue
            for t in batch:
                category, confidence = answers.get(t.id, (None, 0.0))
                if category and category != "Other" and confidence >= LOCAL_LLM_ACCEPT:
                    self._decide(t, category, "local_llm", LOCAL_LLM_CONFIDENCE, model.name)
        return pending  # suggestions stay in review, and Claude may still answer

    def _claude_step(self, pending: list[Txn], txns) -> list[Txn]:
        if not pending:
            return pending
        if not self.use_claude or (self.client is None and not llm.claude_available()):
            self.result.skipped["claude"] = "disabled" if not self.use_claude else llm.NOT_AVAILABLE_REASON
            return pending
        rest, failures = [], 0
        for i in range(0, len(pending), config.CLAUDE_BATCH_SIZE):
            batch = pending[i:i + config.CLAUDE_BATCH_SIZE]
            answers = self._claude_batch(batch) if failures < config.CLAUDE_MAX_FAILED_BATCHES else None
            failures = failures + 1 if answers is None else 0
            for t in batch:
                category, confidence = (answers or {}).get(t.id, (None, 0.0))
                if not category or confidence < config.CLAUDE_MIN_CONFIDENCE or \
                        not self._decide(t, category, "claude", confidence, config.CLAUDE_CATEGORIZE_MODEL):
                    rest.append(t)
        return rest

    def _claude_batch(self, batch: list[Txn]) -> dict | None:
        for wait in (*(3, 10)[:config.CLAUDE_BATCH_RETRIES], None):
            try:
                return ask_claude(batch, self.client)
            except llm.MissingAPIKey:
                self.result.skipped["claude"] = llm.NOT_AVAILABLE_REASON
                return None
            except Exception as e:  # timeout, transport error, bad reply
                self.result.skipped["claude"] = f"error: {type(e).__name__}"
                if wait is not None:
                    time.sleep(wait)
        return None


def write_decisions(conn, decisions: Iterable[Decision]) -> int:
    """Store decisions in one transaction; unchanged ones do not grow the history. Returns how many were written."""
    written = 0
    conn.execute("BEGIN IMMEDIATE")
    try:
        for d in decisions:
            cur = conn.execute("SELECT category, method, confidence, model FROM categorizations"
                               " WHERE txn_id = ? AND is_current = 1", (d.txn_id,)).fetchone()
            if cur and (cur["method"] in LOCKED_METHODS and d.method not in LOCKED_METHODS
                        or tuple(cur) == (d.category, d.method, d.confidence, d.model)):
                continue
            set_categorization(conn, d.txn_id, d.category, d.method, d.confidence, d.model)
            written += 1
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return written


def run(conn=None, *, limit: int | None = None, dry_run: bool = False, **options) -> Result:
    if conn is None:
        with connect() as own:
            return run(own, limit=limit, dry_run=dry_run, **options)
    result = Cascade(conn, **options).run(limit)
    if not dry_run:
        write_decisions(conn, result.decisions.values())
    return result


def main() -> int:
    ap = argparse.ArgumentParser(prog="python -m engine.intel.categorize", description="Label the ledger's transactions.")
    ap.add_argument("--limit", type=int, help="most rows to send past the rules step")
    ap.add_argument("--dry-run", action="store_true", help="compute but do not write")
    ap.add_argument("--no-local", action="store_true", help="skip the local models")
    ap.add_argument("--no-claude", action="store_true", help="skip Claude even when it is enabled")
    args = ap.parse_args()
    if not paths.db_path().exists():
        print("No ledger yet. Run: python -m engine.ingest", file=sys.stderr)
        return 1
    result = run(limit=args.limit, dry_run=args.dry_run, use_local=not args.no_local, use_claude=not args.no_claude)
    print(json.dumps(result.summary(), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
