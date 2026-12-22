"""Natural-language Q&A over the ledger with one strictly read-only tool, ``run_sql``.

Backends (LEDGER_ASK_BACKEND):
  agent_sdk  - Claude Agent SDK, built-in tools disabled, run_sql as an in-process MCP tool (default
               when claude_agent_sdk is importable; the only backend that works with a Claude
               subscription login and no ANTHROPIC_API_KEY)
  messages   - Anthropic SDK streaming tool-use loop (fallback; needs ANTHROPIC_API_KEY)

The SQL guard is layered: the database is opened with ``mode=ro``; only one SELECT/WITH statement is
accepted (no ``;`` chaining); a SQLite authorizer denies every action except SELECT/READ/FUNCTION and
returns NULL for account ids, masks, names and addresses; rows are capped at 500; a progress handler
aborts slow queries; every returned string passes through ``redact``.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import queue
import re
import sqlite3
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from engine import config as paths
from engine.ledger import FLOWS

from . import config, llm
from .redact import account_ref, is_sensitive_key, redact_rows, redact_text

log = logging.getLogger(__name__)

ROW_CAP = 500
SQL_TIMEOUT_S = 5.0
MAX_TOOL_ROUNDS = 10
SAFE_ACCOUNT_COLUMNS = ("institution", "type", "currency")
DENIED_TABLE_RE = re.compile(r"token|secret|credential|password|oauth|session|^plaid_", re.I)
SAFE_VIEWS = ("v_transactions", "v_accounts")

_ALLOWED_ACTIONS = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION,
                    getattr(sqlite3, "SQLITE_RECURSIVE", 33)}


class SQLRejected(ValueError):
    pass


# --- SQL guard ----------------------------------------------------------------------------------
_VIEW_REDEFINED = re.compile(r"\bv_(?:transactions|accounts)\b[\"'\]`]?\s*(?:\([^)]*\)\s*)?AS\s*(?:NOT\s+)?"
                             r"(?:MATERIALIZED\s*)?\(", re.I)


def _strip_comments(sql: str) -> str:
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    return re.sub(r"--[^\n]*", " ", sql)


def check_sql(sql: str) -> str:
    """Validate a statement textually. Returns the cleaned single statement or raises SQLRejected."""
    if not isinstance(sql, str) or not sql.strip():
        raise SQLRejected("empty query")
    cleaned = _strip_comments(sql).strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].rstrip()
    if ";" in cleaned:
        raise SQLRejected("only a single statement is allowed (no ';')")
    first = re.match(r"[\s(]*([A-Za-z]+)", cleaned)
    if not first or first.group(1).upper() not in ("SELECT", "WITH"):
        raise SQLRejected("only SELECT queries are allowed")
    if re.search(r"\b(ATTACH|DETACH|PRAGMA|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|VACUUM|REINDEX)\b\s",
                 re.sub(r"'(?:[^']|'')*'", "''", cleaned), re.I):
        # Data-changing keywords outside string literals. (The authorizer and mode=ro also block them.)
        raise SQLRejected("only read-only SELECT queries are allowed")
    if _VIEW_REDEFINED.search(cleaned):
        # SQLite reports a CTE's name to the authorizer as if it were a view, so this would unhide account ids.
        raise SQLRejected("v_transactions and v_accounts cannot be redefined")
    return cleaned


def _authorizer(action: int, arg1, arg2, dbname, source):
    if action not in _ALLOWED_ACTIONS:
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_READ:
        table, column = (arg1 or ""), (arg2 or "")
        if DENIED_TABLE_RE.search(table):
            return sqlite3.SQLITE_DENY
        if source in SAFE_VIEWS:
            return sqlite3.SQLITE_OK  # our views wrap ids in acct_ref() and drop sensitive columns
        if table.lower() in SCHEMA_TABLES:
            return sqlite3.SQLITE_OK
        if column_hidden(table, column):
            return sqlite3.SQLITE_IGNORE  # reads as NULL
    return sqlite3.SQLITE_OK


SCHEMA_TABLES = ("sqlite_master", "sqlite_schema", "sqlite_temp_master", "sqlite_temp_schema", "sqlite_sequence")
PEOPLE_TABLES = re.compile(r"account|user|profile|owner|payee|counterpart|institution_login|contact", re.I)


def column_hidden(table: str, column: str) -> bool:
    """Columns that must never reach Claude: everything in accounts except safe metadata, and anything
    that looks like an account id, mask, number, address or contact detail. A bare 'name' column is only
    hidden in tables about accounts or people (a category 'name' is fine)."""
    if not column:
        return False
    t, c = table.lower(), column.lower()
    if t == "accounts":
        return c not in SAFE_ACCOUNT_COLUMNS
    if c == "source_ref" or (t, c) == ("loans", "id"):   # a file name, a bank connection id, a loan account id
        return True
    if c == "name" or c.endswith("_name"):
        return bool(PEOPLE_TABLES.search(t)) or c in ("full_name", "first_name", "last_name", "holder_name",
                                                       "owner_name", "official_name")
    return is_sensitive_key(c)


def _columns(conn: sqlite3.Connection, table: str) -> list[str]:
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]


def open_readonly(path: Path | str | None = None) -> sqlite3.Connection:
    p = Path(path) if path else paths.db_path()
    if not p.exists():
        raise FileNotFoundError(f"ledger not found: {p}")
    conn = sqlite3.connect(f"file:{p}?mode=ro", uri=True, timeout=5.0, check_same_thread=False)
    conn.create_function("acct_ref", 1, account_ref, deterministic=True)
    cols = [c for c in _columns(conn, "transactions") if not column_hidden("transactions", c)]
    conn.execute("CREATE TEMP VIEW v_transactions AS SELECT " + ", ".join(cols)
                 + ", acct_ref(account_id) AS account_ref FROM main.transactions WHERE is_stale = 0")
    conn.execute("CREATE TEMP VIEW v_accounts AS SELECT acct_ref(id) AS account_ref, "
                 + ", ".join(SAFE_ACCOUNT_COLUMNS) + " FROM main.accounts")
    conn.set_authorizer(_authorizer)
    return conn


def run_sql(sql: str, *, db_path: Path | str | None = None, conn: sqlite3.Connection | None = None,
            row_cap: int = ROW_CAP, timeout_s: float = SQL_TIMEOUT_S) -> dict:
    """Execute one read-only SELECT. Returns {columns, rows, row_count, truncated} (redacted) or raises."""
    stmt = check_sql(sql)
    own = conn is None
    conn = conn or open_readonly(db_path)
    deadline = time.monotonic() + timeout_s
    conn.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 10_000)
    try:
        cur = conn.execute(stmt)
        if cur.description is None:
            raise SQLRejected("statement returned no result set")
        columns = [d[0] for d in cur.description]
        rows = cur.fetchmany(row_cap + 1)
        truncated = len(rows) > row_cap
        rows = rows[:row_cap]
        columns, out_rows = redact_rows(columns, rows)
        return {"columns": columns, "rows": out_rows, "row_count": len(out_rows), "truncated": truncated}
    except sqlite3.OperationalError as e:
        if "interrupted" in str(e):
            raise SQLRejected(f"query exceeded {timeout_s:.0f}s and was stopped") from e
        raise SQLRejected(f"SQLite error: {e}") from e
    except sqlite3.DatabaseError as e:
        if "not authorized" in str(e) or "prohibited" in str(e):
            raise SQLRejected("query not allowed: read-only access to the ledger only") from e
        raise SQLRejected(f"SQLite error: {e}") from e
    finally:
        conn.set_progress_handler(None, 0)
        if own:
            conn.close()


def run_sql_tool_result(sql: str, db_path=None) -> tuple[str, bool]:
    """JSON string for a tool_result and an is_error flag."""
    try:
        res = run_sql(sql, db_path=db_path)
        return json.dumps(res, default=str), False
    except (SQLRejected, FileNotFoundError) as e:
        return json.dumps({"error": str(e)}), True


# --- prompt -------------------------------------------------------------------------------------
def schema_description(db_path=None) -> str:
    """Tables and the columns a query can read, from a plain read-only connection (the guarded one denies PRAGMA)."""
    conn = sqlite3.connect(f"file:{db_path or paths.db_path()}?mode=ro", uri=True)
    try:
        tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")]
        return "\n".join(f"- {t}({', '.join(c for c in _columns(conn, t) if not column_hidden(t, c))})"
                         for t in tables if t != "accounts" and not t.startswith("sqlite_") and not DENIED_TABLE_RE.search(t))
    finally:
        conn.close()


def system_prompt(db_path=None) -> str:
    return "\n".join([
        "You answer the owner's questions about their personal finances by querying their SQLite ledger "
        "with the run_sql tool, then explaining the answer briefly and concretely in plain English.",
        "",
        "Ledger tables:",
        schema_description(db_path),
        "",
        "Temporary views (prefer v_transactions for every question):",
        "- v_transactions: the live transactions only (is_stale = 0 already applied), every "
        "transactions column plus account_ref (a stable pseudonym; raw account ids are hidden)",
        "- v_accounts(account_ref, institution, type, ...): account metadata without numbers, masks or names",
        "",
        "Conventions:",
        "- If you query transactions directly, ALWAYS filter is_stale = 0 (hidden rows).",
        "- amount_cents is an integer in cents. Negative = money out, positive = money in. Divide by 100.0 for dollars.",
        "- posted_date is 'YYYY-MM-DD' text: use substr(posted_date,1,7) for the month.",
        "- flow is one of: " + ", ".join(FLOWS) + ".",
        "- Spending = flow 'spend' (negative amounts) net of flow 'refund'. Never count card_payment, own_transfer, "
        "investment_transfer, retirement_withdrawal or loan_proceeds as spending or income.",
        "- Income = flow 'income' only.",
        "- source is 'statement', 'bank' (a bank feed row no statement prints yet; is_pending = 1 can still change) or "
        "'loan' (derived: a loan's purchase, payments received and interest). Each amount is counted once.",
        "- transactions.category holds the current category. categorizations has the history (is_current=1 is "
        "the live row; method says how it was decided). corrections are the owner's manual fixes.",
        "- Categories: " + ", ".join(config.CATEGORIES) + ".",
        "",
        "Tool rules: run_sql accepts one read-only SELECT (or WITH ... SELECT); results are capped at 500 rows "
        "and account ids, masks, names and addresses read as NULL or [REDACTED]. Prefer aggregates (SUM, COUNT, "
        "GROUP BY) over listing rows. If a result looks wrong, check flows and signs before answering.",
        "Answer in dollars with two decimals. Say which months/date range you used. Keep it short.",
    ])


def _question_message(question: str, db_path=None) -> str:
    latest = ""
    try:
        res = run_sql("SELECT min(posted_date) AS first, max(posted_date) AS last, count(*) AS n FROM transactions",
                      db_path=db_path)
        if res["rows"]:
            first, last, n = res["rows"][0]
            latest = f"(Ledger covers {first} to {last}, {n} transactions. Today is {time.strftime('%Y-%m-%d')}.)\n\n"
    except Exception:
        pass
    return latest + redact_text(question.strip())


RUN_SQL_DESCRIPTION = (
    "Run one read-only SQLite SELECT against the owner's ledger and get JSON {columns, rows, row_count, "
    "truncated}. Max 500 rows. Account identifiers and personal details are hidden."
)
RUN_SQL_SCHEMA = {
    "type": "object",
    "properties": {"sql": {"type": "string", "description": "A single SELECT or WITH ... SELECT statement"}},
    "required": ["sql"],
    "additionalProperties": False,
}


# --- backends -----------------------------------------------------------------------------------
def _agent_sdk_installed() -> bool:
    try:
        import claude_agent_sdk  # noqa: F401

        return True
    except ImportError:
        return False


def backend_name() -> str:
    """agent_sdk unless forced otherwise; a subscription login (no key) always needs agent_sdk."""
    choice = os.environ.get("LEDGER_ASK_BACKEND", "").strip().lower()
    if llm.api_key() is None:
        return "agent_sdk"
    if choice in ("agent_sdk", "messages"):
        return choice
    return "agent_sdk" if _agent_sdk_installed() else "messages"


def stream_answer(question: str, *, db_path=None, client=None, backend: str | None = None) -> Iterator[dict]:
    """Yield events: {type: 'text', text} | {type: 'tool', sql, row_count?, error?} | {type: 'error', message}
    | {type: 'done', backend}."""
    if not question or not question.strip():
        yield {"type": "error", "message": "Ask a question about your spending."}
        return
    if client is None and not llm.claude_available():
        yield {"type": "error", "message": llm.MISSING_KEY_MESSAGE}
        return
    backend = backend or backend_name()
    if backend == "agent_sdk" and client is None and not _agent_sdk_installed():
        yield {"type": "error", "message": "claude-agent-sdk is not installed (needed for the subscription login)."}
        return
    if backend == "agent_sdk" and client is None:
        yield from _sync_from_async(_agent_sdk_stream(question, db_path))
    else:
        yield from _messages_stream(question, db_path, client)


def _messages_stream(question: str, db_path, client) -> Iterator[dict]:
    import anthropic

    client = client or llm.get_client(timeout=300.0)
    tools = [{"name": "run_sql", "description": RUN_SQL_DESCRIPTION, "input_schema": RUN_SQL_SCHEMA,
              "eager_input_streaming": True}]
    system = [{"type": "text", "text": system_prompt(db_path), "cache_control": {"type": "ephemeral"}}]
    messages: list[dict[str, Any]] = [{"role": "user", "content": _question_message(question, db_path)}]
    use_fallbacks = True

    for _round in range(MAX_TOOL_ROUNDS + 1):
        kwargs = dict(model=config.CLAUDE_ASK_MODEL, max_tokens=16000, system=system, tools=tools,
                      messages=messages, output_config={"effort": "medium"})
        try:
            if use_fallbacks:
                stream_cm = client.beta.messages.stream(**kwargs, betas=["server-side-fallback-2026-07-01"],
                                                        fallbacks="default")
            else:
                stream_cm = client.messages.stream(**kwargs)
            with stream_cm as stream:
                for event in stream:
                    if getattr(event, "type", None) == "text":
                        yield {"type": "text", "text": event.text}
                response = stream.get_final_message()
        except anthropic.BadRequestError as e:
            if use_fallbacks and "fallback" in str(e).lower():
                use_fallbacks = False  # account without the fallback beta: retry plainly
                continue
            yield {"type": "error", "message": f"Claude rejected the request ({e.status_code})."}
            return
        except ValueError:
            yield {"type": "error", "message": "Claude sent an unreadable tool call; please ask again."}
            return
        except anthropic.APIError as e:
            yield {"type": "error", "message": f"Claude request failed: {type(e).__name__}"}
            return

        if response.stop_reason == "refusal":
            yield {"type": "error", "message": "Claude declined to answer this question."}
            return
        tool_uses = [b for b in response.content if getattr(b, "type", None) == "tool_use"]
        if not tool_uses:
            yield {"type": "done", "backend": "messages"}
            return
        if response.stop_reason == "max_tokens":
            yield {"type": "error", "message": "The answer was cut off; try a narrower question."}
            return
        results = []
        for b in tool_uses:
            sql = b.input.get("sql") if isinstance(b.input, dict) else None
            if b.name != "run_sql" or not isinstance(sql, str):
                results.append({"type": "tool_result", "tool_use_id": b.id, "is_error": True,
                                "content": json.dumps({"error": "INVALID_INPUT: expected {sql: string}"})})
                continue
            content, is_error = run_sql_tool_result(sql, db_path)
            ev = {"type": "tool", "sql": sql}
            ev.update({"error": json.loads(content)["error"]} if is_error else
                      {"row_count": json.loads(content)["row_count"]})
            yield ev
            results.append({"type": "tool_result", "tool_use_id": b.id, "content": content, "is_error": is_error})
        messages.append({"role": "assistant", "content": response.content})
        messages.append({"role": "user", "content": results})
    yield {"type": "error", "message": "Stopped after too many queries; try a more specific question."}


# Streaming. The API sends the reply to a request that follows a tool result in one burst at the end
# (measured with Sonnet and Opus 5.5 through the Claude Code CLI: first byte ~3 s after the request, every
# text delta within ~10 ms after it; a first turn streams token by token). So the agent_sdk backend works in
# two steps: (1) the agent runs the SQL it needs and replies READY; (2) a fresh, tool-free request writes the
# answer from the question and those query results; being a first turn, it streams as Claude writes it.
READY = "READY"
GATHER_INSTRUCTION = (
    "\n\nThis step gathers the data only. Call run_sql for every number the answer needs. When you have them, "
    f"reply with exactly {READY} and nothing else: the answer is written in a separate step from your query "
    "results. If the question needs no data from the ledger, answer it directly instead.")
ANSWER_INSTRUCTION = (
    "\n\nThe queries have already been run: their SQL and results are in the message (results are JSON "
    "{columns, rows, row_count, truncated}). Write the answer from them only; there is no tool in this step. "
    "Never invent a number the results do not support; if they cannot answer the question, say what is missing.")
RESULT_CHARS = 12000      # per query result in the answer step
RESULTS_CHARS = 60000     # all results together


def answer_message(question: str, results: list[tuple[str, str]], db_path=None) -> str:
    """The answer step's prompt: the question, then each query and its (truncated) JSON result."""
    parts, used = [], 0
    for i, (sql, content) in enumerate(results, 1):
        body = content if len(content) <= RESULT_CHARS else content[:RESULT_CHARS] + " ...[cut]"
        if used + len(body) > RESULTS_CHARS:
            parts.append(f"Query {i}: (left out: the results are too long)\n{sql}")
            continue
        used += len(body)
        parts.append(f"Query {i}:\n{sql}\nResult {i}:\n{body}")
    return (_question_message(question, db_path) + "\n\nQuery results from the ledger:\n\n"
            + ("\n\n".join(parts) if parts else "(no queries were run)"))


async def _agent_sdk_stream(question: str, db_path):
    from claude_agent_sdk import AssistantMessage, ResultMessage, StreamEvent, create_sdk_mcp_server, query, tool

    events: list[dict] = []
    results: list[tuple[str, str]] = []   # (sql, JSON result) for the answer step

    @tool("run_sql", RUN_SQL_DESCRIPTION, RUN_SQL_SCHEMA)
    async def _run_sql(args: dict) -> dict:
        sql = args.get("sql") if isinstance(args, dict) else None
        if not isinstance(sql, str):
            return {"content": [{"type": "text", "text": '{"error": "expected {sql: string}"}'}], "is_error": True}
        content, is_error = run_sql_tool_result(sql, db_path)
        events.append({"type": "tool", "sql": sql, **({"error": json.loads(content)["error"]} if is_error
                                                      else {"row_count": json.loads(content)["row_count"]})})
        results.append((sql, content))
        return {"content": [{"type": "text", "text": content}], "is_error": is_error}

    server = create_sdk_mcp_server("ledger", tools=[_run_sql])
    # llm.agent_options: no built-in tools (no Bash/Read/Edit/Web), no settings/hooks/CLAUDE.md, no skills or
    # slash commands, no session transcripts, an empty cwd; the API key only when set (else subscription login).
    system = system_prompt(db_path)
    options = llm.agent_options(
        model=config.CLAUDE_ASK_MODEL,
        system=system + GATHER_INSTRUCTION,
        max_turns=MAX_TOOL_ROUNDS,
        effort="medium",
        mcp_servers={"ledger": server},
        allowed_tools=["mcp__ledger__run_sql"],
        include_partial_messages=True,
    )
    held, shown = "", False       # first-turn text: held while it could still be READY, then streamed live
    tool_turn = False             # a tool call happened: later text from this step is dropped
    auth_failed = False
    final = None
    async for msg in query(prompt=_question_message(question, db_path), options=options):
        while events:
            yield events.pop(0)
        if isinstance(msg, StreamEvent):
            ev = msg.event or {}
            if ev.get("type") == "content_block_start" and (ev.get("content_block") or {}).get("type") == "tool_use":
                tool_turn = True
            if not tool_turn and ev.get("type") == "content_block_delta" and \
                    (ev.get("delta") or {}).get("type") == "text_delta":
                text = ev["delta"].get("text", "")
                if shown:
                    yield {"type": "text", "text": text}
                else:
                    held += text
                    if not READY.startswith(held.strip()):
                        shown = True
                        yield {"type": "text", "text": held}
        elif isinstance(msg, AssistantMessage):
            auth_failed = auth_failed or msg.error == "authentication_failed"
        elif isinstance(msg, ResultMessage):
            while events:
                yield events.pop(0)
            final = msg
    if final is None:
        yield {"type": "error", "message": "Claude sent no answer; please ask again."}
        return
    if auth_failed or (final.is_error and llm.is_auth_failure(final.result, final.api_error_status)):
        llm.forget_auth_status()
        yield {"type": "error", "message": llm.MISSING_KEY_MESSAGE}
        return
    if final.is_error and not (results and final.subtype == "error_max_turns"):
        yield {"type": "error", "message": f"Claude request failed ({final.subtype})."}
        return
    if shown and not tool_turn:  # answered directly in the first turn: already streamed
        yield {"type": "done", "backend": "agent_sdk", "claude_auth": llm.auth_mode()}
        return

    # step 2: the answer, streamed
    options = llm.agent_options(model=config.CLAUDE_ASK_MODEL, system=system + ANSWER_INSTRUCTION, max_turns=1,
                                effort="medium", include_partial_messages=True)
    saw_text, final = False, None
    async for msg in query(prompt=answer_message(question, results, db_path), options=options):
        if isinstance(msg, StreamEvent):
            ev = msg.event or {}
            if ev.get("type") == "content_block_delta" and (ev.get("delta") or {}).get("type") == "text_delta":
                saw_text = True
                yield {"type": "text", "text": ev["delta"].get("text", "")}
        elif isinstance(msg, AssistantMessage):
            auth_failed = auth_failed or msg.error == "authentication_failed"
        elif isinstance(msg, ResultMessage):
            final = msg
    if final is None or auth_failed or final.is_error:
        if auth_failed or (final is not None and llm.is_auth_failure(final.result, final.api_error_status)):
            llm.forget_auth_status()
            yield {"type": "error", "message": llm.MISSING_KEY_MESSAGE}
        else:
            yield {"type": "error", "message": f"Claude request failed ({final.subtype if final else 'no result'})."}
        return
    if not saw_text and final.result:
        yield {"type": "text", "text": final.result}
    yield {"type": "done", "backend": "agent_sdk", "claude_auth": llm.auth_mode()}


def _sync_from_async(agen) -> Iterator[dict]:
    """Drive an async generator on a private event loop thread and yield its items synchronously."""
    q: queue.Queue = queue.Queue()
    done = object()

    def runner():
        async def consume():
            try:
                async for item in agen:
                    q.put(item)
            except Exception as e:  # surface as an event; never leak the key or a traceback
                log.warning("agent sdk ask failed: %s", type(e).__name__)
                q.put({"type": "error", "message": f"Claude request failed: {type(e).__name__}"})
            finally:
                q.put(done)

        asyncio.run(consume())

    threading.Thread(target=runner, daemon=True).start()
    while True:
        item = q.get()
        if item is done:
            return
        yield item
