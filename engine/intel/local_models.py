"""Optional on-device models (Apple Silicon / mlx). Every entry point returns None when the model or
runtime is unavailable, so the cascade simply skips that step.

Models are only loaded if already in the Hugging Face cache, or if LEDGER_ALLOW_MODEL_DOWNLOAD=1.
Set LEDGER_DISABLE_LOCAL_MODELS=1 to skip both steps entirely (tests do this).
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections.abc import Sequence

from . import config

log = logging.getLogger(__name__)
_lock = threading.Lock()
_embedder_cache: dict[str, object] = {}
_llm_cache: dict[str, object] = {}


def local_models_disabled() -> bool:
    return config.flag("LEDGER_DISABLE_LOCAL_MODELS")


def is_cached(repo_id: str) -> bool:
    try:
        from huggingface_hub import snapshot_download

        snapshot_download(repo_id, local_files_only=True)
        return True
    except Exception:
        return False


def _available(repo_id: str) -> bool:
    return is_cached(repo_id) or config.flag("LEDGER_ALLOW_MODEL_DOWNLOAD")


def local_path(repo_id: str) -> str:
    """The cached snapshot directory when present (no network call at all), else the repo id
    (mlx-lm then downloads it: only reached when LEDGER_ALLOW_MODEL_DOWNLOAD=1)."""
    try:
        from huggingface_hub import snapshot_download

        return snapshot_download(repo_id, local_files_only=True)
    except Exception:
        return repo_id


# --- embeddings ---------------------------------------------------------------------------------
class MlxEmbedder:
    """Qwen3-Embedding via mlx: last-token pooling over the final hidden state, L2-normalised."""

    def __init__(self, repo_id: str):
        from mlx_lm import load

        self.repo_id = repo_id
        self.model, self.tokenizer = load(local_path(repo_id))
        self.eos_id = self.tokenizer.eos_token_id

    @property
    def name(self) -> str:
        return self.repo_id

    def embed(self, texts: Sequence[str], batch_size: int = 32):
        import mlx.core as mx
        import numpy as np

        out = []
        for i in range(0, len(texts), batch_size):
            chunk = texts[i:i + batch_size]
            ids = [self.tokenizer.encode(t)[:96] for t in chunk]
            ids = [x + [self.eos_id] if (not x or x[-1] != self.eos_id) else x for x in ids]
            width = max(len(x) for x in ids)
            # Right padding is safe: attention is causal, so the last real token never sees pads.
            padded = mx.array([x + [self.eos_id] * (width - len(x)) for x in ids])
            hidden = self.model.model(padded)  # (B, T, D), final norm applied
            last = mx.array([len(x) - 1 for x in ids])
            vecs = hidden[mx.arange(len(ids)), last]
            vecs = vecs / mx.linalg.norm(vecs, axis=-1, keepdims=True)
            mx.eval(vecs)
            out.append(np.array(vecs.astype(mx.float32)))
        return np.concatenate(out, axis=0) if out else np.zeros((0, 1), dtype="float32")


def get_embedder():
    """Return an embedder or None (skipped gracefully)."""
    if local_models_disabled():
        return None
    with _lock:
        if "e" in _embedder_cache:
            return _embedder_cache["e"]
        emb = None
        try:
            import mlx.core  # noqa: F401
            import mlx_lm  # noqa: F401

            if _available(config.EMBED_MODEL):
                emb = MlxEmbedder(config.EMBED_MODEL)
        except Exception as e:  # ImportError, load failure
            log.info("mlx embedder unavailable: %s", e)
        _embedder_cache["e"] = emb
        return emb


# --- local LLM ----------------------------------------------------------------------------------
class LocalTimeout(RuntimeError):
    """A local generation passed its time limit."""


class LocalLLM:
    def __init__(self, repo_id: str):
        from mlx_lm import load

        self.repo_id = repo_id
        t0 = time.perf_counter()
        self.model, self.tokenizer = load(local_path(repo_id))
        self.load_seconds = time.perf_counter() - t0
        self.last_stats: dict = {}

    @property
    def name(self) -> str:
        return self.repo_id

    def complete(self, system: str, user: str, max_tokens: int = 512, timeout: float | None = None) -> str:
        """Greedy completion. ``timeout`` (seconds) stops generation at the next token after the deadline
        and raises LocalTimeout: mlx generation is GPU-bound and cannot be interrupted any other way."""
        from mlx_lm import stream_generate
        from mlx_lm.sample_utils import make_sampler

        messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        try:
            prompt = self.tokenizer.apply_chat_template(
                messages, add_generation_prompt=True, tokenize=False, enable_thinking=False)
        except TypeError:
            prompt = self.tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=False)
        t0 = time.perf_counter()
        parts = []
        for resp in stream_generate(self.model, self.tokenizer, prompt=prompt, max_tokens=max_tokens,
                                    sampler=make_sampler(temp=0.0)):
            parts.append(resp.text)
            if timeout and time.perf_counter() - t0 > timeout:
                raise LocalTimeout(f"local model passed its {timeout:.0f}s limit")
        text = "".join(parts)
        dt = time.perf_counter() - t0
        n_out = len(self.tokenizer.encode(text))
        self.last_stats = {"seconds": dt, "output_tokens": n_out,
                           "prompt_tokens": len(self.tokenizer.encode(prompt)),
                           "tokens_per_second": n_out / dt if dt else 0.0}
        return re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()


def get_local_llm():
    if local_models_disabled() or config.flag("LEDGER_DISABLE_LOCAL_LLM"):
        return None
    with _lock:
        if "m" in _llm_cache:
            return _llm_cache["m"]
        llm = None
        try:
            import mlx_lm  # noqa: F401

            if _available(config.LOCAL_LLM_MODEL):
                llm = LocalLLM(config.LOCAL_LLM_MODEL)
        except Exception as e:  # ImportError, load failure
            log.info("local LLM unavailable: %s", e)
        _llm_cache["m"] = llm
        return llm


def parse_json_lines(text: str) -> list[dict]:
    """Pull JSON objects out of model output (tolerates code fences / chatter)."""
    m = re.search(r"\[.*\]", text, re.S)
    if m:
        try:
            data = json.loads(m.group(0))
            if isinstance(data, list):
                return [d for d in data if isinstance(d, dict)]
        except json.JSONDecodeError:
            pass
    out = []
    for line in text.splitlines():
        line = line.strip().rstrip(",")
        if line.startswith("{") and line.endswith("}"):
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return out
