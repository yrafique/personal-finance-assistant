"use client";

import { useEffect, useRef } from "react";
import { useAccountLookup, useTransactionEditor } from "@/lib/edit";
import { countsAsSpending, flowLabel } from "@/lib/flows";
import { formatDay, formatPercent, normalizeConfidence, todayISO } from "@/lib/format";
import type { Transaction } from "@/lib/types";
import { CategorySelect } from "./CategorySelect";
import { useToast } from "./Toast";
import { Badge, Money } from "./ui";
import { Monogram } from "./viz/Monogram";
import "./txn.css";

export const LOW_CONFIDENCE = 0.7;

/**
 * The transaction table. Category is a one-click picker: the change shows at
 * once (optimistic), saves in the background, and can be undone from the toast.
 * Below 760px each row becomes a two-line list item.
 */
export function TxnTable({
  items,
  focusId,
  caption,
  onOpen,
}: {
  items: Transaction[];
  focusId?: string | null;
  caption: string;
  /** When set, the description opens the transaction's details. */
  onOpen?: (t: Transaction) => void;
}) {
  const edit = useTransactionEditor();
  const toast = useToast();
  const accounts = useAccountLookup();
  const year = Number(todayISO().slice(0, 4));
  const focusRef = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    focusRef.current?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [focusId, items.length]);

  const recategorize = async (t: Transaction, category: string) => {
    if (category === t.category) return;
    const before = t.category;
    const saved = await edit(t, { category });
    if (saved) {
      toast({
        message: `${t.merchant ?? "Transaction"} moved to ${category}`,
        action: before
          ? {
              label: "Undo",
              onAction: () => {
                void edit({ ...t, category }, { category: before });
              },
            }
          : undefined,
      });
    }
  };

  return (
    <div className="table-scroll">
      <table className="txn-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Description</th>
            <th scope="col">Account</th>
            <th scope="col">Category</th>
            <th scope="col" className="num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((t) => {
            const conf = normalizeConfidence(t.confidence);
            const low = conf !== null && conf < LOW_CONFIDENCE && t.method !== "manual";
            const name = t.merchant || t.description_raw;
            const focused = focusId !== null && focusId !== undefined && String(t.id) === focusId;
            return (
              <tr
                key={String(t.id)}
                ref={focused ? focusRef : undefined}
                className={[focused ? "is-focus" : "", onOpen ? "is-openable" : ""].filter(Boolean).join(" ") || undefined}
                data-txn-id={String(t.id)}
                onClick={
                  onOpen
                    ? (e) => {
                        // The category picker and other controls keep their own clicks.
                        if ((e.target as HTMLElement).closest("select, button, a, input")) return;
                        onOpen(t);
                      }
                    : undefined
                }
              >
                <td className="c-date txn-date">{formatDay(t.posted_date, year)}</td>
                <td className="c-desc">
                  <div className="txn-line">
                    <Monogram name={name} category={t.category} size={34} className="txn-mono" />
                    <div className="txn-desc">
                      <div className="txn-merchant">
                        {onOpen ? (
                          <button
                            type="button"
                            className="txn-open"
                            onClick={() => onOpen(t)}
                            aria-haspopup="dialog"
                            aria-label={`${name}, show details`}
                          >
                            {name}
                          </button>
                        ) : (
                          <span>{name}</span>
                        )}
                        {low ? (
                          <span className="low-conf" title={`Low confidence (${formatPercent(conf!)})`}>
                            <span className="sr-only">Low confidence</span>
                          </span>
                        ) : null}
                      </div>
                      <div className="txn-raw" title={t.description_raw}>
                        {t.description_raw}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="c-account txn-account">{accounts.label(t.account_id)}</td>
                <td className="c-cat">
                  <div className="txn-cat">
                    <CategorySelect
                      value={t.category}
                      label={`Category for ${t.merchant ?? t.description_raw}, ${formatDay(t.posted_date, year)}`}
                      withIcon
                      onChange={(c) => void recategorize(t, c)}
                    />
                    {t.is_pending ? <Badge>Pending</Badge> : null}
                    {!countsAsSpending(t.flow) && t.flow !== "income" ? <Badge>{flowLabel(t.flow)}</Badge> : null}
                  </div>
                </td>
                <td className="c-amount num txn-amount">
                  <Money cents={t.amount_cents} currency={t.currency} tone="inflow" sign="always" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
