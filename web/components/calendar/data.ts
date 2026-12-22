"use client";

import useSWR from "swr";
import { withQuery } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { formatMonthDay } from "./dates";
import type { CalendarEvent, CashflowProjection } from "./types";

export const useCalendarEvents = (from: string, to: string) => useSWR<CalendarEvent[]>(withQuery("/api/calendar", { from, to }));

export const useCashflow = (to: string) => useSWR<CashflowProjection>(withQuery("/api/calendar/cashflow", { to }));

/** Net of the amounts that are known; unknown (null) amounts don't count. */
export function netCents(events: CalendarEvent[]): number {
  return events.reduce((s, e) => s + (e.amount_cents ?? 0), 0);
}

export function groupByDate(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const map = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const list = map.get(e.date);
    if (list) list.push(e);
    else map.set(e.date, [e]);
  }
  return map;
}

const rank = (e: CalendarEvent) => (e.kind === "income" ? 0 : e.amount_cents === null ? 2 : 1);

/** By date; within a day, money in first, then the largest amounts, then dates with no amount. */
export function orderEvents(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort(
    (a, b) =>
      (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
      rank(a) - rank(b) ||
      Math.abs(b.amount_cents ?? 0) - Math.abs(a.amount_cents ?? 0) ||
      a.title.localeCompare(b.title),
  );
}

/** "December 1, 3 items, net −$1,234.56" */
export function dayLabel(date: string, events: CalendarEvent[]): string {
  const n = events.length;
  if (n === 0) return `${formatMonthDay(date)}, nothing scheduled`;
  const net = netCents(events);
  const items = `${n} ${n === 1 ? "item" : "items"}`;
  if (net === 0) return `${formatMonthDay(date)}, ${items}`;
  return `${formatMonthDay(date)}, ${items}, net ${formatMoney(net, { sign: net > 0 ? "always" : "auto" })}`;
}

/** Short money for tight cells: "−$200" under $1,000, "+$1.2K" above. */
export function shortMoney(cents: number): string {
  const sign = cents > 0 ? "always" : "auto";
  return Math.abs(cents) < 100_000
    ? formatMoney(cents, { sign, wholeDollars: true })
    : formatMoney(cents, { sign, compact: true });
}

/** Money going out on a day: the known negative amounts, as positive cents. Unknown amounts don't count. */
export function outCents(events: CalendarEvent[]): number {
  return events.reduce((s, e) => s + (e.amount_cents !== null && e.amount_cents < 0 ? -e.amount_cents : 0), 0);
}

export const HEAT_LEVELS = 5;

/**
 * Heat level 1..5 for each day that has money going out (0 = none), on a square-root scale of
 * the month's biggest day: a huge day reads darkest, ordinary days stay pale, and a
 * day with half the money out of another is visibly, not just barely, lighter.
 */
export function heatByDay(days: string[], byDate: Map<string, CalendarEvent[]>): Map<string, { out: number; level: number }> {
  const out = new Map<string, number>();
  for (const d of days) {
    const v = outCents(byDate.get(d) ?? []);
    if (v > 0) out.set(d, v);
  }
  const max = Math.max(0, ...out.values());
  const res = new Map<string, { out: number; level: number }>();
  for (const [d, v] of out) res.set(d, { out: v, level: Math.min(HEAT_LEVELS, Math.max(1, Math.ceil(HEAT_LEVELS * Math.sqrt(v / max)))) });
  return res;
}
