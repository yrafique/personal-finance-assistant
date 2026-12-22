"use client";

import { useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { InlineState, PageHeader } from "@/components/ui";
import { addDays, isValidMonth, monthOf, todayISO } from "@/lib/format";
import { useUrlState } from "@/lib/hooks";
import { groupByDate, orderEvents, useCalendarEvents, useCashflow } from "./data";
import { monthBounds, monthGrid } from "./dates";
import { DaySheet } from "./DaySheet";
import { KindFilter } from "./KindFilter";
import { ATTENTION_DAYS, CashAlert, LIST_AHEAD_DAYS, ListView } from "./ListView";
import { MonthGrid } from "./MonthGrid";
import { isKind, type CalendarEvent, type CalendarKind } from "./types";
import "./calendar.css";

type View = "month" | "list";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function parseKinds(raw: string | null): Set<CalendarKind> {
  return new Set((raw ?? "").split(",").filter(isKind));
}

export function CalendarScreen() {
  const { get, set } = useUrlState();
  const today = todayISO();
  const thisMonth = monthOf(today);
  const bounds = monthBounds(today);

  const view: View = get("view") === "list" ? "list" : "month";
  const rawMonth = get("month");
  const month = isValidMonth(rawMonth) && rawMonth >= bounds.min && rawMonth <= bounds.max ? rawMonth : thisMonth;
  const kindsParam = get("kinds");
  const kinds = useMemo(() => parseKinds(kindsParam), [kindsParam]);
  const dayParam = get("day");
  const [openDay, setOpenDay] = useState<string | null>(() => (dayParam && ISO_DAY.test(dayParam) ? dayParam : null));

  // Month view fetches the visible weeks; list view fetches the last 30 days and the next ~3 months.
  const listTo = addDays(today, LIST_AHEAD_DAYS);
  const range = view === "month" ? monthGrid(month) : { from: addDays(today, -ATTENTION_DAYS), to: listTo };
  const res = useCalendarEvents(range.from, range.to);
  const cash = useCashflow(listTo);

  const all = useMemo(() => orderEvents(res.data ?? []), [res.data]);
  const counts = useMemo(() => {
    const m = new Map<CalendarKind, number>();
    for (const e of all) m.set(e.kind, (m.get(e.kind) ?? 0) + 1);
    return m;
  }, [all]);
  const shown = useMemo(() => (kinds.size ? all.filter((e) => kinds.has(e.kind)) : all), [all, kinds]);
  const byDate = useMemo(() => groupByDate(shown), [shown]);
  const dayEvents: CalendarEvent[] = openDay ? (byDate.get(openDay) ?? []) : [];

  const setView = (v: View) => set({ view: v === "month" ? null : "list" });
  const setMonth = (m: string) => set({ month: m === thisMonth ? null : m });
  const setKinds = (next: Set<CalendarKind>) => set({ kinds: next.size ? [...next].join(",") : null });
  const closeDay = () => {
    setOpenDay(null);
    if (new URLSearchParams(window.location.search).has("day")) set({ day: null });
  };

  return (
    <Page className="cal-page">
      <PageHeader
        title="Calendar"
        subtitle="Pay, bills, card statements and payments, with your projected chequing balance"
        actions={
            <div className="segmented" role="group" aria-label="View">
              <button type="button" aria-pressed={view === "month"} onClick={() => setView("month")}>
                Month
              </button>
              <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
                List
              </button>
            </div>
        }
      />

      <CashAlert
        cash={cash.data}
        today={today}
        action={
          view === "month" ? (
            <button type="button" className="btn btn-plain" onClick={() => setView("list")}>
              See the days
            </button>
          ) : undefined
        }
      />

      <KindFilter selected={kinds} counts={counts} onChange={setKinds} />

      {view === "month" ? (
        <section className="card cal-card" aria-label="Month">
          {res.error ? (
            <InlineState error={res.error} what="The calendar" onRetry={() => res.mutate()} />
          ) : (
            <MonthGrid
              month={month}
              today={today}
              byDate={byDate}
              loading={!res.data}
              onMonthChange={setMonth}
              onOpenDay={setOpenDay}
            />
          )}
        </section>
      ) : (
        <ListView
          events={shown}
          loading={!res.data && !res.error}
          error={res.error}
          onRetry={() => res.mutate()}
          cash={cash.data}
          cashError={cash.error}
          today={today}
          onOpenDay={setOpenDay}
        />
      )}

      <DaySheet date={openDay} events={dayEvents} onClose={closeDay} />
    </Page>
  );
}
