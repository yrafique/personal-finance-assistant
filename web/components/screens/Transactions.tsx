"use client";

import { useCallback, useEffect, useState } from "react";
import { IconBank, IconChevronLeft, IconChevronRight, IconClose, IconSearch, IconSwap, IconTag } from "@/components/Icons";
import { MonthPicker } from "@/components/MonthPicker";
import { Page } from "@/components/Page";
import { TxnDrawer } from "@/components/TxnDrawer";
import { TxnTable } from "@/components/TxnTable";
import { Card, EmptyState, InlineState, PageHeader, SkeletonRows } from "@/components/ui";
import { CategoryIcon } from "@/components/viz/CategoryIcon";
import { accountLabel } from "@/lib/edit";
import { FLOW_LABELS } from "@/lib/flows";
import { formatCount, formatMonth, isValidMonth } from "@/lib/format";
import { useAccounts, useCategories, useMonthList, useTransactions, useUrlState } from "@/lib/hooks";
import { FLOWS, type Transaction } from "@/lib/types";

import "@/components/txn.css";

const PAGE_SIZE = 50;

export function TransactionsScreen() {
  const { get, set } = useUrlState();
  const monthList = useMonthList();
  const { months } = monthList;
  const accounts = useAccounts();
  const categories = useCategories();

  const monthParam = get("month");
  const month = monthParam === "all" ? null : isValidMonth(monthParam) ? monthParam : (months[0] ?? null);
  // With no month in the URL the newest month is the default, so the month list must load first.
  // If it fails, or there are no months at all, say so instead of waiting forever.
  const needsMonthList = monthParam !== "all" && !isValidMonth(monthParam) && months.length === 0;
  const monthsFailed = needsMonthList && !!monthList.error;
  const noMonths = needsMonthList && !monthList.error && !monthList.isLoading && monthList.data !== undefined;
  const waitingForMonth = needsMonthList;
  const account = get("account");
  const category = get("category");
  const flow = get("flow");
  const q = get("q") ?? "";
  const page = Math.max(0, Number(get("page") ?? 0) || 0);
  const focus = get("focus");

  // The search box updates the URL 200ms after typing stops.
  const [search, setSearch] = useState(q);
  // Back/Forward (or a link) changed ?q: follow it, unless it is what was just typed.
  const [prevQ, setPrevQ] = useState(q);
  if (q !== prevQ) {
    setPrevQ(q);
    if (q !== search.trim()) setSearch(q);
  }
  useEffect(() => {
    if (search === q) return;
    // Typing replaces the history entry: Back should not replay each keystroke.
    const t = setTimeout(() => set({ q: search.trim() || null, page: null, focus: null }, "replace"), 200);
    return () => clearTimeout(t);
  }, [search, q, set]);

  const query = waitingForMonth
    ? null
    : {
        month,
        account_id: account,
        category,
        flow,
        q: q || null,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      };
  const txns = useTransactions(query);
  const [openTxn, setOpenTxn] = useState<Transaction | null>(null);
  const closeDrawer = useCallback(() => setOpenTxn(null), []);
  // Keep the open transaction in step with edits made while it is open.
  const shownTxn = openTxn ? (txns.data?.items.find((t) => String(t.id) === String(openTxn.id)) ?? openTxn) : null;

  const total = txns.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const first = total ? page * PAGE_SIZE + 1 : 0;
  const last = Math.min(total, (page + 1) * PAGE_SIZE);
  const filtered = !!(account || category || flow || q);

  const accountName = account ? (accounts.data ?? []).map((a) => ({ id: String(a.id), label: accountLabel(a) })).find((a) => a.id === account)?.label : null;

  const update = (u: Record<string, string | null>) => set({ ...u, page: null, focus: null });

  return (
    <Page>
      <PageHeader
        title="Transactions"
        subtitle={
          txns.data
            ? `${formatCount(total)} ${total === 1 ? "transaction" : "transactions"}${month ? ` in ${formatMonth(month)}` : ""}`
            : "Every purchase, payment and transfer"
        }
        actions={
          <MonthPicker
            month={monthParam === "all" ? "all" : month}
            months={months}
            allowAll
            placeholder={monthsFailed || noMonths ? "No months" : "Loading…"}
            onChange={(m) => update({ month: m })}
          />
        }
      />

      <div className="filters" role="search">
        <label className="search">
          <IconSearch size={16} />
          <span className="sr-only">Search transactions</span>
          <input
            className="input"
            type="search"
            placeholder="Search merchant, description or amount"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearch("");
            }}
          />
        </label>
        <div className="filter-field">
          <span className="filter-icon" aria-hidden="true">
            <IconBank size={16} />
          </span>
          <select className="select has-icon" aria-label="Account" value={account ?? ""} onChange={(e) => update({ account: e.target.value || null })}>
            <option value="">All accounts</option>
            {(accounts.data ?? []).map((a) => (
              <option key={String(a.id)} value={String(a.id)}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </div>
        <div className="filter-field">
          <span className="filter-icon" aria-hidden="true">
            {category ? <CategoryIcon name={category} size={20} /> : <IconTag size={16} />}
          </span>
          <select className="select has-icon" aria-label="Category" value={category ?? ""} onChange={(e) => update({ category: e.target.value || null })}>
            <option value="">All categories</option>
            {(categories.data ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="filter-field">
          <span className="filter-icon" aria-hidden="true">
            <IconSwap size={16} />
          </span>
          <select className="select has-icon" aria-label="Kind" value={flow ?? ""} onChange={(e) => update({ flow: e.target.value || null })}>
            <option value="">All kinds</option>
            {FLOWS.map((f) => (
              <option key={f} value={f}>
                {FLOW_LABELS[f]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn"
          disabled={!filtered}
          onClick={() => {
            setSearch("");
            update({ account: null, category: null, flow: null, q: null });
          }}
        >
          Clear filters
        </button>
      </div>

      {filtered ? (
        <ul className="filter-chips" aria-label="Active filters">
          {category ? (
            <li>
              <button type="button" className="filter-chip" aria-label={`Remove category filter: ${category}`} onClick={() => update({ category: null })}>
                <CategoryIcon name={category} size={20} round />
                <span>{category}</span>
                <IconClose size={13} />
              </button>
            </li>
          ) : null}
          {account ? (
            <li>
              <button type="button" className="filter-chip" aria-label="Remove account filter" onClick={() => update({ account: null })}>
                <IconBank size={15} />
                <span>{accountName ?? "Account"}</span>
                <IconClose size={13} />
              </button>
            </li>
          ) : null}
          {flow ? (
            <li>
              <button type="button" className="filter-chip" aria-label="Remove kind filter" onClick={() => update({ flow: null })}>
                <IconSwap size={15} />
                <span>{FLOW_LABELS[flow as keyof typeof FLOW_LABELS] ?? flow}</span>
                <IconClose size={13} />
              </button>
            </li>
          ) : null}
          {q ? (
            <li>
              <button
                type="button"
                className="filter-chip"
                aria-label="Remove search filter"
                onClick={() => {
                  setSearch("");
                  update({ q: null });
                }}
              >
                <IconSearch size={15} />
                <span>“{q}”</span>
                <IconClose size={13} />
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}

      <Card className="is-flush">
        {monthsFailed ? (
          <div style={{ padding: 20 }}>
            <InlineState error={monthList.error} what="Transactions" onRetry={() => monthList.mutate()} />
          </div>
        ) : noMonths ? (
          <EmptyState
            title="No transactions yet"
            body="Import a statement, and every transaction will be listed here."
          />
        ) : txns.error ? (
          <div style={{ padding: 20 }}>
            <InlineState error={txns.error} what="Transactions" onRetry={() => txns.mutate()} />
          </div>
        ) : !txns.data ? (
          <div style={{ padding: 20 }}>
            <SkeletonRows rows={10} height={40} />
          </div>
        ) : txns.data.items.length === 0 ? (
          <EmptyState
            art={filtered ? "search" : "inbox"}
            title={filtered ? "No matches" : "No transactions"}
            body={filtered ? "Try a different search, or clear the filters." : "Nothing was recorded for this period."}
          />
        ) : (
          <div aria-busy={txns.isValidating} style={{ opacity: txns.isValidating && txns.isLoading ? 0.6 : 1 }}>
            <TxnTable items={txns.data.items} focusId={focus} caption="Transactions" onOpen={setOpenTxn} />
          </div>
        )}
        {txns.data && total > 0 ? (
          <div className="table-footer">
            <span className="money">
              {formatCount(first)}–{formatCount(last)} of {formatCount(total)}
            </span>
            <div className="pager">
              <button
                type="button"
                className="icon-btn is-small"
                aria-label="Previous page"
                disabled={page === 0}
                onClick={() => set({ page: page - 1 > 0 ? String(page - 1) : null })}
              >
                <IconChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="icon-btn is-small"
                aria-label="Next page"
                disabled={page + 1 >= pages}
                onClick={() => set({ page: String(page + 1) })}
              >
                <IconChevronRight size={18} />
              </button>
            </div>
          </div>
        ) : null}
      </Card>
      <TxnDrawer txn={shownTxn} onClose={closeDrawer} />
    </Page>
  );
}
