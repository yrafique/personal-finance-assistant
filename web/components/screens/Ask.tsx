"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ComponentType, type CSSProperties, type FormEvent } from "react";
import { IconBasket, IconCompare, IconRepeat, IconSend, IconSpending, IconStop, type IconProps } from "@/components/Icons";
import { Markdown } from "@/components/Markdown";
import { Page } from "@/components/Page";
import { InlineState, PageHeader } from "@/components/ui";
import { EmptyArt } from "@/components/viz/EmptyArt";
import { spring } from "@/lib/motion";
import { streamAsk, type AskEvent } from "@/lib/sse";
import "./ask.css";

type Step = Extract<AskEvent, { type: "tool" }>;

interface Message {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Queries the assistant ran while working out the answer. */
  steps?: Step[];
  streaming?: boolean;
  error?: unknown;
  stopped?: boolean;
}

const SUGGESTIONS: { text: string; icon: ComponentType<IconProps>; tint: string }[] = [
  { text: "Where did my money go this month?", icon: IconSpending, tint: "var(--c-transfer)" },
  { text: "How much do I spend on groceries?", icon: IconBasket, tint: "var(--cat-food)" },
  { text: "What subscriptions am I paying for?", icon: IconRepeat, tint: "var(--cat-leisure)" },
  { text: "What changed compared to last month?", icon: IconCompare, tint: "var(--c-income)" },
];

function stepLabel(s: Step): string {
  if (s.error) return "A query didn’t work, so it tried another";
  if (s.rowCount !== null) return `Looked through your transactions · ${s.rowCount} ${s.rowCount === 1 ? "row" : "rows"}`;
  return "Looked through your transactions";
}

function StepList({ steps, showSql = false }: { steps: Step[]; showSql?: boolean }) {
  return (
    <ol className="ask-steps">
      {steps.map((s, i) => (
        <li key={i} className={s.error ? "is-error" : undefined}>
          <span>
            {stepLabel(s)}
            {showSql && s.sql ? <code className="ask-sql">{s.sql}</code> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Shown until the first words arrive. The backend runs its queries first and
 * sends the answer at the end, so each query is listed as it happens.
 */
function Thinking({ steps }: { steps: Step[] }) {
  return (
    <div className="ask-thinking" role="status">
      <span className="ask-thinking-title">
        <span className="ask-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {steps.length ? "Working it out…" : "Thinking…"}
      </span>
      {steps.length ? <StepList steps={steps} /> : null}
    </div>
  );
}

export function AskScreen() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const idRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const update = (id: number, fn: (m: Message) => Message) =>
    setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    const userId = ++idRef.current;
    const botId = ++idRef.current;
    setMessages((ms) => [...ms, { id: userId, role: "user", text: q }, { id: botId, role: "assistant", text: "", streaming: true }]);
    setDraft("");
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      for await (const ev of streamAsk(q, controller.signal)) {
        if (ev.type === "text") update(botId, (m) => ({ ...m, text: m.text + ev.text }));
        else update(botId, (m) => ({ ...m, steps: [...(m.steps ?? []), ev] }));
      }
      update(botId, (m) => ({ ...m, streaming: false }));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        update(botId, (m) => ({ ...m, streaming: false, stopped: true }));
      } else {
        update(botId, (m) => ({ ...m, streaming: false, error: err }));
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
      inputRef.current?.focus();
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(draft);
  };

  return (
    <Page>
      <PageHeader title="Ask" subtitle="Questions about your money, answered from your own transactions" />
      <div className="chat">
        <div className="chat-log" role="log" aria-live="polite" aria-relevant="additions text" aria-label="Conversation">
          {messages.length === 0 ? (
            <div className="ask-intro">
              <EmptyArt kind="chat" size={112} />
              <p className="ask-intro-title">Ask anything about your money</p>
              <p className="secondary">Try one of these, or ask your own:</p>
              <div className="suggestions">
                {SUGGESTIONS.map(({ text, icon: Glyph, tint }) => (
                  <button key={text} type="button" className="chip" onClick={() => void ask(text)}>
                    <span className="chip-icon" style={{ "--tint": tint } as CSSProperties} aria-hidden="true">
                      <Glyph size={16} />
                    </span>
                    <span>{text}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <AnimatePresence initial={false}>
            {messages.map((m) =>
              m.error ? (
                <motion.div key={m.id} className="msg-error" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
                  <InlineState error={m.error} what="Ask" compact />
                </motion.div>
              ) : (
                <motion.div
                  key={m.id}
                  className={`msg msg-${m.role}`}
                  data-role={m.role}
                  aria-busy={m.streaming || undefined}
                  // A critically damped spring rises the bubble out of the composer; with reduced
                  // motion the app-wide MotionConfig keeps only the fade.
                  initial={{ opacity: 0, y: 14, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={spring}
                  style={{ transformOrigin: m.role === "user" ? "bottom right" : "bottom left" }}
                >
                  {m.role === "assistant" ? (
                    <>
                      {m.streaming && !m.text ? (
                        <Thinking steps={m.steps ?? []} />
                      ) : m.steps?.length ? (
                        <details className="ask-steps-details">
                          <summary>
                            Checked your data with {m.steps.length} {m.steps.length === 1 ? "query" : "queries"}
                          </summary>
                          <StepList steps={m.steps} showSql />
                        </details>
                      ) : null}
                      {m.text ? <Markdown className="msg-body">{m.text}</Markdown> : null}
                      {m.streaming && m.text ? <span className="caret" aria-hidden="true" /> : null}
                      {m.stopped ? <p className="t-footnote secondary">Stopped.</p> : null}
                    </>
                  ) : (
                    m.text
                  )}
                </motion.div>
              ),
            )}
          </AnimatePresence>
          <div ref={endRef} />
        </div>

        <div className="composer">
          <form onSubmit={onSubmit}>
            <label htmlFor="ask-input" className="sr-only">
              Your question
            </label>
            <textarea
              id="ask-input"
              ref={inputRef}
              rows={1}
              placeholder="Ask about your spending…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void ask(draft);
                }
              }}
            />
            {busy ? (
              <button type="button" className="send-btn" aria-label="Stop answering" onClick={() => abortRef.current?.abort()}>
                <IconStop size={18} />
              </button>
            ) : (
              <button type="submit" className="send-btn" aria-label="Send question" disabled={!draft.trim()}>
                <IconSend size={18} />
              </button>
            )}
          </form>
          <p className="disclosure">Answers are generated from your data and can be wrong. Check figures that matter.</p>
        </div>
      </div>
    </Page>
  );
}
