"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import useSWR, { type SWRConfiguration } from "swr";
import { ApiError, getJSON, withQuery } from "./api";
import { isValidMonth, monthEnd, shiftMonth, todayISO } from "./format";
import type {
  Account,
  Anomaly,
  Coverage,
  FlowGraph,
  Health,
  Loan,
  MonthTotal,
  Reconciliation,
  Recurring,
  Report,
  ReviewQueue,
  Summary,
  Transaction,
  TransactionPage,
} from "./types";

export const swrConfig: SWRConfiguration = {
  fetcher: (key: string) => getJSON(key),
  revalidateOnFocus: false,
  dedupingInterval: 4000,
  keepPreviousData: true,
  // 501/503 mean "not ready" or "no key": retrying will not change that.
  shouldRetryOnError: (err: unknown) =>
    !(err instanceof ApiError && (err.kind === "not-ready" || err.kind === "unavailable" || err.kind === "not-found")),
  errorRetryCount: 2,
};

export const useHealth = () => useSWR<Health>("/api/health", { refreshInterval: 60_000 });
export const useAccounts = () => useSWR<Account[]>("/api/accounts");
export const useMonths = () => useSWR<MonthTotal[]>("/api/months");
export const useCategories = () => useSWR<string[]>("/api/categories");
export const useCoverage = () => useSWR<Coverage[]>("/api/coverage");
export const useRecurring = () => useSWR<Recurring[]>("/api/recurring");
export const useAnomalies = () => useSWR<Anomaly[]>("/api/anomalies");
export const REVIEW_KEY = "/api/review-queue";
export const useReviewQueue = () => useSWR<ReviewQueue>(REVIEW_KEY);
export const useReconciliation = () => useSWR<Reconciliation[]>("/api/reconciliation");

export const useLoans = () => useSWR<Loan[]>("/api/loans");
export const useReport = (month: string | null) => useSWR<Report>(month ? withQuery("/api/report", { month }) : null);
export const useFlows = (from: string | null, to: string | null) =>
  useSWR<FlowGraph>(from && to ? withQuery("/api/flows", { from, to }) : null);
/** The transactions behind one node or one link of the money-flow diagram. */
export const useFlowRows = (from: string, to: string, part: { node: string } | { source: string; target: string }) =>
  useSWR<Transaction[]>(withQuery("/api/flows/transactions", { from, to, ...part }), { keepPreviousData: false });

export const summaryKey = (month: string | null) => (month ? withQuery("/api/summary", { month }) : null);
export const useSummary = (month: string | null) => useSWR<Summary>(summaryKey(month));

/** Spending between the 1st of `month` and `through` (inclusive): total and per category, in positive cents. */
export interface PeriodSpend {
  month: string;
  through: string;
  total: number;
  byCategory: Record<string, number>;
}

/**
 * Spending for the first days of a month, summed from the transaction list the
 * same way the API sums a month: spend debits minus refunds. Used to compare a month in
 * progress with the same days of the month before (Nov 1–28 vs Oct 1–28).
 */
export function usePeriodSpend(month: string | null, through: string | null) {
  const key = month && through ? ["period-spend", month, through] : null;
  return useSWR<PeriodSpend>(key, async () => {
    const m = month!;
    const last = through! < monthEnd(m) ? through! : monthEnd(m);
    const byCategory: Record<string, number> = {};
    let total = 0;
    const PAGE = 1000;
    for (const flow of ["spend", "refund"] as const) {
      for (let offset = 0, guard = 0; guard < 20; offset += PAGE, guard++) {
        const page = await getJSON<TransactionPage>(
          withQuery("/api/transactions", { month: m, flow, limit: PAGE, offset }),
        );
        for (const t of page.items) {
          if (t.posted_date > last) continue;
          if (flow === "spend" && t.amount_cents >= 0) continue;
          const cents = -t.amount_cents;
          total += cents;
          const c = t.category || "Uncategorized";
          byCategory[c] = (byCategory[c] ?? 0) + cents;
        }
        if (page.items.length < PAGE || offset + PAGE >= page.total) break;
      }
    }
    return { month: m, through: last, total, byCategory };
  });
}

/**
 * For a month still in progress, the same span of the month before: Nov 1–28 → Oct 1–28.
 * Null for a finished month.
 */
export function sameDaysLastMonth(month: string | null, today = todayISO()): { prevMonth: string; through: string; day: number } | null {
  if (!month || month !== today.slice(0, 7)) return null;
  const prevMonth = shiftMonth(month, -1);
  const day = Number(today.slice(8, 10));
  const end = monthEnd(prevMonth);
  const through = `${prevMonth}-${String(day).padStart(2, "0")}`;
  return { prevMonth, through: through < end ? through : end, day };
}

export interface TxnQuery {
  month?: string | null;
  account_id?: string | null;
  category?: string | null;
  flow?: string | null;
  q?: string | null;
  limit?: number;
  offset?: number;
}

export const useTransactions = (q: TxnQuery | null) =>
  useSWR<TransactionPage>(q ? withQuery("/api/transactions", { ...q }) : null);

/** Months that have data, newest first. */
export function useMonthList() {
  const res = useMonths();
  const months = useMemo(
    () => (res.data ? [...res.data].map((m) => m.month).sort().reverse() : []),
    [res.data],
  );
  return { ...res, months };
}

// ------------------------------------------------------------------ URL state
// Filters live in the URL so every view is linkable and the back button works.
// Updates use history.pushState/replaceState, which Next.js folds into its router.
// Discrete choices (a filter, a month, a page) push, so Back undoes them; continuous
// input such as typing in a search box replaces, so Back doesn't replay every keystroke.

export function useUrlState() {
  const params = useSearchParams();
  const pathname = usePathname();

  const get = useCallback((key: string) => params.get(key), [params]);

  const set = useCallback(
    (updates: Record<string, string | null | undefined>, mode: "replace" | "push" = "push") => {
      const next = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(updates)) {
        if (v === null || v === undefined || v === "") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      const url = qs ? `${pathname}?${qs}` : pathname;
      // Nothing changed: never stack a duplicate history entry.
      if (url === `${window.location.pathname}${window.location.search}`) return;
      if (mode === "push") window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    },
    [pathname],
  );

  return { params, get, set };
}

/**
 * The month in view: ?month=YYYY-MM, else the newest month that has data.
 * Returns null until the month list has loaded (or when there is no data).
 */
export function useSelectedMonth({ preferComplete = false }: { preferComplete?: boolean } = {}) {
  const { get, set } = useUrlState();
  const { months, error, isLoading, mutate } = useMonthList();
  const fromUrl = get("month");
  const fallback = preferComplete ? (lastCompleteMonth(months) ?? months[0]) : months[0];
  const month = isValidMonth(fromUrl) ? fromUrl : (fallback ?? null);
  const setMonth = useCallback((m: string) => set({ month: m }), [set]);
  const retryMonths = useCallback(() => void mutate(), [mutate]);
  return { month, months, setMonth, monthsError: error as unknown, monthsLoading: isLoading, retryMonths };
}

/** Today's calendar month is still in progress; the newest month before it is the last full one. */
export function isPartialMonth(month: string | null | undefined): boolean {
  return !!month && month >= todayISO().slice(0, 7);
}
export function lastCompleteMonth(monthsNewestFirst: string[]): string | undefined {
  return monthsNewestFirst.find((m) => !isPartialMonth(m));
}

// ------------------------------------------------------------------ media

function subscribeMedia(query: string) {
  return (cb: () => void) => {
    const mql = window.matchMedia(query);
    mql.addEventListener("change", cb);
    return () => mql.removeEventListener("change", cb);
  };
}

export function useMediaQuery(query: string, serverValue = false): boolean {
  const subscribe = useMemo(() => subscribeMedia(query), [query]);
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

export const useReducedMotion = () => useMediaQuery("(prefers-reduced-motion: reduce)");
