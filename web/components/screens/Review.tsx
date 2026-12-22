"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { useSWRConfig } from "swr";
import { CategorySelect } from "@/components/CategorySelect";
import { IconCheck, IconSparkle } from "@/components/Icons";
import { Page } from "@/components/Page";
import { useToast } from "@/components/Toast";
import { Badge, Card, EmptyState, InlineState, Money, PageHeader, SkeletonRows } from "@/components/ui";
import { CategoryChip } from "@/components/viz/CategoryIcon";
import { Monogram } from "@/components/viz/Monogram";
import { Rings } from "@/components/viz/Ring";
import { ApiError, patchTransaction, runCategorizer } from "@/lib/api";
import { useAccountLookup } from "@/lib/edit";
import { FLOW_LABELS, METHOD_LABELS, flowLabel } from "@/lib/flows";
import { formatDay, formatPercent, normalizeConfidence, todayISO } from "@/lib/format";
import { REVIEW_KEY, useReviewQueue } from "@/lib/hooks";
import { spring } from "@/lib/motion";
import { FLOWS, type Flow, type Transaction, type TransactionPatch } from "@/lib/types";
import "@/components/txn.css";
import "./review.css";

/** A small ring plus the number: how sure the categorizer was. Colour is a hint; the percentage is the fact. */
function Confidence({ value }: { value: number | null }) {
  if (value === null) return null;
  const color = value < 0.34 ? "var(--c-spend)" : value < 0.67 ? "var(--c-debt)" : "var(--c-income)";
  return (
    <span className="confidence" title="How sure the categorizer was">
      <Rings rings={[{ value, color }]} size={22} stroke={4} />
      <span>{formatPercent(value)} sure</span>
    </span>
  );
}

function CategorizerButton() {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await runCategorizer();
          const parts = Object.entries(r.by_method)
            .filter(([, n]) => n > 0)
            .map(([m, n]) => `${n} by ${(METHOD_LABELS[m] ?? m).toLowerCase()}`);
          toast({ message: `Categorized ${r.processed}${parts.length ? ` (${parts.join(", ")})` : ""}` });
          void mutate((k) => typeof k === "string" && k.startsWith("/api/"));
        } catch (err) {
          const msg =
            err instanceof ApiError && (err.kind === "unavailable" || err.kind === "not-ready")
              ? "The categorizer isn’t available right now (it may need an API key)."
              : "The categorizer couldn’t run. Nothing was changed.";
          toast({ message: msg, tone: "error" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <IconSparkle size={16} />
      {busy ? "Categorizing…" : "Run categorizer"}
    </button>
  );
}

export function ReviewScreen() {
  const queue = useReviewQueue();
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const accounts = useAccountLookup();
  const year = Number(todayISO().slice(0, 4));

  const resolve = async (t: Transaction, patch: TransactionPatch, verb: string) => {
    const key = REVIEW_KEY;
    const before = queue.data ?? { total: 0, items: [] };
    // Optimistic: the item leaves the queue now; it returns if the save fails.
    await mutate(
      key,
      { total: Math.max(0, before.total - 1), items: before.items.filter((x) => String(x.id) !== String(t.id)) },
      { revalidate: false },
    );
    try {
      await patchTransaction(t.id, patch);
      toast({ message: `${verb}: ${t.merchant ?? t.description_raw}` });
      void mutate(
        (k) =>
          typeof k === "string" &&
          ["/api/transactions", "/api/summary", "/api/months"].some((p) => k.startsWith(p)),
      );
    } catch {
      await mutate(key, before, { revalidate: false });
      toast({ message: "That didn’t save. The item is back in the queue.", tone: "error" });
    }
  };

  const items = queue.data?.items ?? [];
  const total = queue.data?.total ?? 0;

  return (
    <Page>
      <PageHeader
        title="Review"
        subtitle={
          queue.data
            ? total
              ? `${total.toLocaleString("en-CA")} ${total === 1 ? "transaction" : "transactions"} without a sure category`
              : "All caught up"
            : "Transactions without a sure category"
        }
        actions={<CategorizerButton />}
      />

      {queue.error ? (
        <InlineState error={queue.error} what="The review queue" onRetry={() => queue.mutate()} />
      ) : !queue.data ? (
        <SkeletonRows rows={5} height={78} />
      ) : items.length === 0 && total === 0 ? (
        <Card>
          <EmptyState
            art="done"
            title="Nothing to review"
            body="Every transaction has a confident category. New low-confidence ones will show up here."
          />
        </Card>
      ) : (
        <ul className="review-list" aria-label="Transactions to review">
          {/* popLayout takes the leaving card out of the flow at once, so the cards below
              glide up into the gap (a transform-only layout animation) while it slides away. */}
          <AnimatePresence initial={false} mode="popLayout">
            {items.map((t) => {
              const conf = normalizeConfidence(t.confidence);
              const name = t.merchant || t.description_raw;
              return (
                <motion.li
                  key={String(t.id)}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 48, scale: 0.97, transition: spring }}
                  transition={spring}
                  data-txn-id={String(t.id)}
                >
                  <div className="review-card">
                    <Monogram name={name} category={t.category} size={44} className="review-mono" />
                    <div className="review-main">
                      <div className="review-top">
                        <span className="review-merchant">{name}</span>
                        <Money cents={t.amount_cents} currency={t.currency} sign="always" tone="inflow" className="txn-amount" />
                      </div>
                      <p className="review-raw">{t.description_raw}</p>
                      <div className="review-suggest">
                        {t.category ? <span className="review-suggest-label">Suggested</span> : null}
                        <CategoryChip name={t.category ?? "Uncategorized"} />
                        <Confidence value={conf} />
                      </div>
                      <div className="review-meta">
                        <span>{formatDay(t.posted_date, year)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{accounts.label(t.account_id)}</span>
                        {t.method ? <Badge>{METHOD_LABELS[t.method] ?? t.method}</Badge> : null}
                        {t.flow !== "spend" ? <Badge tone="accent">{flowLabel(t.flow)}</Badge> : null}
                      </div>
                    </div>
                    <div className="review-actions">
                      <CategorySelect
                        className="select"
                        withIcon
                        value={t.category}
                        label={`Change category for ${name}`}
                        onChange={(c) => void resolve(t, { category: c }, `Moved to ${c}`)}
                      />
                      <select
                        className="select"
                        aria-label={`Kind of transaction for ${name}`}
                        value={(FLOWS as readonly string[]).includes(t.flow) ? t.flow : ""}
                        onChange={(e) => void resolve(t, { flow: e.target.value as Flow }, `Marked as ${flowLabel(e.target.value)}`)}
                      >
                        {!(FLOWS as readonly string[]).includes(t.flow) ? <option value="">{flowLabel(t.flow)}</option> : null}
                        {FLOWS.map((f) => (
                          <option key={f} value={f}>
                            {FLOW_LABELS[f]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-primary review-confirm"
                        disabled={!t.category}
                        aria-label={`Confirm ${t.category ?? "Uncategorized"} for ${name}`}
                        onClick={() =>
                          void resolve(
                            t,
                            { category: t.category ?? "Uncategorized", flow: (FLOWS as readonly string[]).includes(t.flow) ? (t.flow as Flow) : undefined },
                            `Confirmed ${t.category ?? "Uncategorized"}`,
                          )
                        }
                      >
                        <IconCheck size={16} /> Confirm
                      </button>
                    </div>
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
      {queue.data && total > items.length ? (
        <p className="secondary t-footnote" style={{ textAlign: "center" }}>
          Showing the {items.length} most recent of {total.toLocaleString("en-CA")}. Resolve these to see more.
        </p>
      ) : null}
    </Page>
  );
}
