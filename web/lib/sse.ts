// Streams the answer from POST /api/ask.
//
// The backend sends one JSON object per `data:` line:
//   {"type":"tool","sql":"…","row_count":3}   a query it ran (or {"error":"…"} if it failed)
//   {"type":"text","text":"…"}                answer text
//   {"type":"error","message":"…"}            the answer could not be finished
//   {"type":"done",…}                         end of stream
// The reader stays tolerant of other shapes:
//   - `data:` lines carrying plain text are appended as-is (multi-line data joins with \n);
//   - JSON without a type uses the first string field among text/delta/content/token/answer;
//   - `[DONE]` or an `event: done` ends the stream; `event: error` raises an error;
//   - a non-SSE response body (text/plain) is streamed through unchanged.

import { ApiError, apiFetch, ensureOk } from "./api";

export class StreamError extends Error {}

/** One step of an answer: text to show, or a query the assistant ran on the way. */
export type AskEvent =
  | { type: "text"; text: string }
  | { type: "tool"; sql: string | null; rowCount: number | null; error: string | null };

type Parsed = AskEvent | { type: "done" } | { type: "error"; message: string } | null;

function parseData(data: string): Parsed {
  const trimmed = data.trim();
  if (trimmed === "[DONE]") return { type: "done" };
  if (trimmed.startsWith("{") || trimmed.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") return { type: "text", text: parsed };
      if (parsed && typeof parsed === "object") {
        const o = parsed as Record<string, unknown>;
        const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
        if (o.type === "done") return { type: "done" };
        if (o.type === "error") return { type: "error", message: str("message") ?? str("detail") ?? "The answer could not be finished." };
        if (o.type === "tool") {
          return { type: "tool", sql: str("sql"), rowCount: typeof o.row_count === "number" ? o.row_count : null, error: str("error") };
        }
        for (const key of ["text", "delta", "content", "token", "answer", "chunk"]) {
          const v = str(key);
          if (v !== null) return { type: "text", text: v };
        }
        return null;
      }
    } catch {
      // Not JSON after all: fall through to raw text.
    }
  }
  return { type: "text", text: data };
}

export async function* streamAsk(question: string, signal?: AbortSignal): AsyncGenerator<AskEvent> {
  const res = await ensureOk(
    await apiFetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ question }),
      signal,
    }),
  );
  if (!res.body) throw new ApiError(502, "The answer stream was empty.");

  const isSSE = (res.headers.get("content-type") ?? "").includes("text/event-stream");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();

  if (!isSSE) {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      if (value) yield { type: "text", text: value };
    }
  }

  let buffer = "";
  let event = "message";
  let dataLines: string[] = [];

  const dispatch = (): { ev?: AskEvent; done?: boolean } => {
    const data = dataLines.join("\n");
    const ev = event;
    event = "message";
    dataLines = [];
    if (ev === "error") {
      const p = parseData(data);
      throw new StreamError((p && p.type === "error" ? p.message : p && p.type === "text" ? p.text : "") || "The answer could not be finished.");
    }
    if (ev === "done" || ev === "end") return { done: true };
    if (!data && ev === "message") return {};
    const p = parseData(data);
    if (!p) return {};
    if (p.type === "done") return { done: true };
    if (p.type === "error") throw new StreamError(p.message);
    if (p.type === "text" && !p.text) return {};
    return { ev: p };
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let nl: number;
    while ((nl = buffer.search(/\r\n|\r|\n/)) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + (buffer.startsWith("\r\n", nl) ? 2 : 1));
      if (line === "") {
        const out = dispatch();
        if (out.ev) yield out.ev;
        if (out.done) {
          await reader.cancel().catch(() => undefined);
          return;
        }
        continue;
      }
      if (line.startsWith(":")) continue; // comment / keep-alive
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      let val = colon === -1 ? "" : line.slice(colon + 1);
      if (val.startsWith(" ")) val = val.slice(1);
      if (field === "data") dataLines.push(val);
      else if (field === "event") event = val;
    }
  }
  if (dataLines.length) {
    const out = dispatch();
    if (out.ev) yield out.ev;
  }
}
