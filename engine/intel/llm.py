"""Claude access: off unless LEDGER_ENABLE_CLAUDE=1, then an API key or the local Claude Code login.

``auth_mode()`` decides:

* ``off``          - LEDGER_ENABLE_CLAUDE is not set. Nothing in this project contacts Claude.
* ``api_key``      - ANTHROPIC_API_KEY is set: the Anthropic SDK with that key. The key is never logged.
* ``subscription`` - no key, but the local Claude Code CLI is signed in: calls go through the Claude Agent SDK under
                     that login. Credentials are never read here; ``claude auth status`` only says whether a login
                     exists.
* ``none``         - enabled, but no credential.

Agent SDK calls run with every built-in tool off, no MCP servers except the one a caller passes, no settings, hooks,
skills or slash commands, no session transcripts on disk, and an empty working directory.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from . import config

MISSING_KEY_MESSAGE = (
    "Claude is off. To use it, start the engine with LEDGER_ENABLE_CLAUDE=1 and either ANTHROPIC_API_KEY or a signed-in "
    "Claude Code CLI. Redacted ledger data is then sent to Anthropic. Everything else works without it."
)
NOT_AVAILABLE_REASON = "Claude is off or not signed in"

log = logging.getLogger(__name__)


class MissingAPIKey(RuntimeError):
    """Claude is off, or there is no usable credential."""

    def __init__(self, message: str = MISSING_KEY_MESSAGE):
        super().__init__(message)


class ClaudeCallError(RuntimeError):
    """An Agent SDK call failed. The message is safe to show (no credentials, no payload)."""


class ClaudeTimeout(ClaudeCallError):
    """An Agent SDK call did not finish within its time limit (the subprocess is stopped)."""


def api_key() -> str | None:
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    return key or None


# --- subscription login detection -----------------------------------------------------------------
_AUTH_TTL_S = 60.0
_auth_cache: dict = {}
_auth_lock = threading.Lock()


def claude_cli_path() -> str | None:
    """The Claude Code binary the Agent SDK will run (its bundled copy first, like the SDK itself)."""
    try:
        import claude_agent_sdk
    except ImportError:
        return None
    bundled = Path(claude_agent_sdk.__file__).parent / "_bundled" / "claude"
    if bundled.is_file():
        return str(bundled)
    import shutil

    return shutil.which("claude")


def _cli_auth_status() -> dict:
    """``{logged_in, method}`` from ``claude auth status --json``. Only these two fields are kept: the
    rest (email, org) is dropped and nothing is logged. Credential files are never touched."""
    cli = claude_cli_path()
    if not cli:
        return {"logged_in": False, "method": "no_cli"}
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    try:
        out = subprocess.run([cli, "auth", "status", "--json"], capture_output=True, text=True, timeout=20,
                             env=env, cwd=sandbox_dir())
        data = json.loads(out.stdout or "{}")
    except (OSError, subprocess.SubprocessError, ValueError):
        return {"logged_in": False, "method": "unknown"}
    return {"logged_in": bool(data.get("loggedIn")), "method": str(data.get("authMethod") or "none")}


def subscription_status(refresh: bool = False) -> dict:
    """Cached (60 s) CLI login status."""
    with _auth_lock:
        hit = _auth_cache.get("status")
        if hit and not refresh and time.monotonic() - hit[0] < _AUTH_TTL_S:
            return hit[1]
    status = _cli_auth_status()
    with _auth_lock:
        _auth_cache["status"] = (time.monotonic(), status)
    return status


def forget_auth_status() -> None:
    with _auth_lock:
        _auth_cache.clear()


def auth_mode() -> str:
    """'off' | 'api_key' | 'subscription' | 'none'. An API key wins, as it does in Claude Code itself."""
    if not config.flag("LEDGER_ENABLE_CLAUDE"):
        return "off"
    if api_key():
        return "api_key"
    return "subscription" if subscription_status()["logged_in"] else "none"


def claude_available() -> bool:
    return auth_mode() in ("api_key", "subscription")


def get_client(timeout: float = 120.0):
    key = api_key()
    if not key:
        raise MissingAPIKey()
    import anthropic

    return anthropic.Anthropic(api_key=key, max_retries=3, timeout=timeout)


def text_of(message) -> str:
    return "".join(b.text for b in message.content if getattr(b, "type", None) == "text")


# --- Agent SDK (subscription path) ----------------------------------------------------------------
_sandbox: list[str] = []


def sandbox_dir() -> str:
    """An empty working directory for Claude Code: no repo files, git status or CLAUDE.md nearby."""
    if not _sandbox:
        _sandbox.append(tempfile.mkdtemp(prefix="ledger-claude-"))
    return _sandbox[0]


AGENT_EXTRA_ARGS = {"no-session-persistence": None, "disable-slash-commands": None}


def agent_env() -> dict:
    """Extra env for the Claude Code subprocess. The key is only passed when set: an empty
    ANTHROPIC_API_KEY must not shadow the subscription login."""
    env = {"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}
    key = api_key()
    if key:
        env["ANTHROPIC_API_KEY"] = key
    return env


def agent_options(*, model: str, system: str, max_turns: int = 1, effort: str | None = None, **extra):
    """Locked-down ClaudeAgentOptions: no built-in tools, no settings, skills, commands or sessions."""
    from claude_agent_sdk import ClaudeAgentOptions

    opts = dict(
        model=model,
        system_prompt=system,
        tools=[],
        allowed_tools=[],
        mcp_servers={},
        strict_mcp_config=True,
        permission_mode="dontAsk",
        setting_sources=[],
        skills=[],
        max_turns=max_turns,
        cwd=sandbox_dir(),
        env=agent_env(),
        extra_args=dict(AGENT_EXTRA_ARGS),
    )
    if effort:
        opts["effort"] = effort
    opts.update(extra)
    return ClaudeAgentOptions(**opts)


@dataclass
class AgentReply:
    text: str
    stop_reason: str | None = None


def is_auth_failure(text: str | None, status: int | None = None) -> bool:
    if status in (401, 403):
        return True
    return bool(text) and bool(re.search(r"not logged in|/login|authentication|invalid api key|oauth token",
                                          text, re.I))


async def _agent_once(prompt: str, options) -> AgentReply:
    from claude_agent_sdk import AssistantMessage, ResultMessage, TextBlock, query

    texts: list[str] = []
    auth_error = False
    result = None
    # Drain the stream completely (returning mid-iteration leaves the SDK's generator half-closed).
    async for msg in query(prompt=prompt, options=options):
        if isinstance(msg, AssistantMessage):
            auth_error = auth_error or msg.error == "authentication_failed"
            texts.extend(b.text for b in msg.content if isinstance(b, TextBlock))
        elif isinstance(msg, ResultMessage):
            result = msg
    if result is None:
        raise ClaudeCallError("Claude returned no result")
    if result.is_error or auth_error:
        if auth_error or is_auth_failure(result.result, result.api_error_status):
            forget_auth_status()
            raise MissingAPIKey()
        raise ClaudeCallError(f"Claude request failed ({result.subtype}"
                              f"{', HTTP ' + str(result.api_error_status) if result.api_error_status else ''})")
    return AgentReply(text=(result.result or "".join(texts)) or "", stop_reason=result.stop_reason)


def run_coro(coro):
    """Run a coroutine to completion from sync code, even when the caller already has a loop."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    box: dict = {}

    def target():
        try:
            box["v"] = asyncio.run(coro)
        except BaseException as e:  # noqa: BLE001 - re-raised in the caller's thread
            box["e"] = e

    t = threading.Thread(target=target, daemon=True)
    t.start()
    t.join()
    if "e" in box:
        raise box["e"]
    return box["v"]


async def _agent_once_limited(prompt: str, options, timeout: float | None) -> AgentReply:
    if not timeout:
        return await _agent_once(prompt, options)
    try:
        # Cancelling the SDK's query closes its transport, which terminates the claude subprocess.
        return await asyncio.wait_for(_agent_once(prompt, options), timeout)
    except TimeoutError:
        raise ClaudeTimeout(f"Claude did not answer within {timeout:.0f}s") from None


def agent_complete(*, model: str, system: str, prompt: str, effort: str | None = None,
                   timeout: float | None = None) -> AgentReply:
    """One prompt in, one text answer out, through the Agent SDK (the subscription path). No tools.
    ``prompt`` must already be redacted by the caller. ``timeout`` (seconds) bounds the whole call."""
    return run_coro(_agent_once_limited(prompt, agent_options(model=model, system=system, effort=effort), timeout))


def parse_json_object(text: str) -> dict:
    """The JSON object in a model reply: plain, fenced in ```json, or with stray prose around it."""
    t = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", t, re.S)
    if fence:
        t = fence.group(1).strip()
    try:
        v = json.loads(t)
        return v if isinstance(v, dict) else {}
    except ValueError:
        pass
    start, end = t.find("{"), t.rfind("}")
    if start >= 0 and end > start:
        try:
            v = json.loads(t[start:end + 1])
            return v if isinstance(v, dict) else {}
        except ValueError:
            return {}
    return {}
