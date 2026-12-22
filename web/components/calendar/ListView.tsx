"use client";

import { useMemo, type ReactNode } from "react";
import { IconAlert } from "@/components/Icons";
import { Badge, Card, EmptyState, InlineState, Money } from "@/components/ui";
import { addDays, daysBetween, formatDay, formatMoney, monthOf, relativeDays } from "@/lib/format";
import { groupByDate } from "./data";
import { formatWeekdayShort } from "./dates";
import { EventAmount, KindTile, StatusPill } from "./parts";
import { KIND_META, type CalendarEvent, type CashflowProjection } from "./types";

/** The list covers today through about three months ahead. */
export const LIST_AHEAD_DAYS = 91;
export const ATTENTION_DAYS = 30;

type GroupKey = "today" | "week" | "month" | "later";
const GROUP_TITLE: Record<GroupKey, string> = {
  today: "Today",
  week: "This week",
  month: "This month",
  later: "Later",
};

function groupOf(date: string, today: string): GroupKey {
  const n = daysBetween(today, date);
  if (n <= 0) return "today";
  if (n <= 6) return "week";
  if (monthOf(date) === monthOf(today)) return "month";
  return "later";
}

function Row({ event: e, onOpen, showDate, today }: { event: CalendarEvent; onOpen: (d: string) => void; showDate?: boolean; today: string }) {
  return (
    <li>
      <button
        type="button"
        className="cal-row"
        data-kind={e.kind}
        data-status={e.status}
        data-date={e.date}
        data-event-id={e.id}
        onClick={() => onOpen(e.date)}
      >
        <span className="cal-row-marker">
          <KindTile event={e} size={34} />
        </span>
        <span className="cal-row-main">
          <span className="cal-row-title">{e.title}</span>
          <span className="cal-row-meta">
            {showDate ? `${formatDay(e.date, Number(today.slice(0, 4)))} (${relativeDays(e.date, today)}) · ` : ""}
            {KIND_META[e.kind].label}
            {e.account_name ? ` · ${e.account_name}` : ""}
          </span>
        </span>
        <span className="cal-row-amount">
          <EventAmount event={e} />
        </span>
        <span className="cal-row-status">
          <StatusPill event={e} />
        </span>
      </button>
    </li>
  );
}

function Balance({ cents, firstNegative }: { cents: number | undefined; firstNegative: boolean }) {
  if (cents === undefined) return null;
  return (
    <span className={`cal-balance ${cents < 0 ? "is-negative" : ""}`} data-balance-cents={cents}>
      {firstNegative ? (
        <Badge tone="critical">
          <IconAlert size={12} /> Below $0
        </Badge>
      ) : null}
      <span className="cal-balance-label">Chequing</span> <Money cents={cents} />
    </span>
  );
}

export function CashAlert({ cash, today, action }: { cash: CashflowProjection | undefined; today: string; action?: ReactNode }) {
  if (!cash?.first_negative_date) return null;
  const year = Number(today.slice(0, 4));
  const low = cash.low_point;
  return (
    <div className="cal-alert" role="status">
      <span className="cal-alert-icon">
        <IconAlert size={18} />
      </span>
      <div className="cal-alert-text">
        <p className="cal-alert-title">
          Chequing is projected to go below $0 on {formatDay(cash.first_negative_date, year)}
          {low ? ` (low point ${formatMoney(low.balance_cents)} on ${formatDay(low.date, year)})` : ""}.
        </p>
        {cash.start_balance_cents !== null && cash.start_as_of ? (
          <p className="cal-alert-body">
            Projected from {formatMoney(cash.start_balance_cents)} on {formatDay(cash.start_as_of, year)}
            {cash.account_name ? ` in ${cash.account_name}` : ""}, with the pay and bills on this calendar.
          </p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function ListView({
  events,
  loading,
  error,
  onRetry,
  cash,
  cashError,
  today,
  onOpenDay,
}: {
  events: CalendarEvent[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  cash: CashflowProjection | undefined;
  cashError: unknown;
  today: string;
  onOpenDay: (date: string) => void;
}) {
  const { attention, groups } = useMemo(() => {
    const since = addDays(today, -ATTENTION_DAYS);
    const until = addDays(today, LIST_AHEAD_DAYS);
    const attention = events.filter((e) => e.status === "overdue" && e.date < today && e.date >= since).reverse();
    const ahead = events.filter((e) => e.date >= today && e.date <= until);
    const groups: { key: GroupKey; days: [string, CalendarEvent[]][] }[] = [];
    for (const [date, list] of groupByDate(ahead)) {
      const key = groupOf(date, today);
      let g = groups.find((x) => x.key === key);
      if (!g) groups.push((g = { key, days: [] }));
      g.days.push([date, list]);
    }
    return { attention, groups };
  }, [events, today]);

  const balances = useMemo(() => new Map((cash?.points ?? []).map((p) => [p.date, p.balance_cents])), [cash]);
  const firstNegative = cash?.first_negative_date ?? null;

  if (error) return <InlineState error={error} what="The calendar" onRetry={onRetry} />;
  if (loading) {
    return (
      <Card>
        <div className="skeleton-rows" role="status" aria-label="Loading">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="skeleton" style={{ height: 44 }} aria-hidden="true" />
          ))}
        </div>
      </Card>
    );
  }

  return (
    <div className="cal-list" data-testid="cal-list">
      {attention.length ? (
        <Card className="cal-group cal-attention" title="Needs attention" subtitle="Expected in the last 30 days but not found in your accounts">
          <ul className="cal-rows" aria-label="Needs attention">
            {attention.map((e) => (
              <Row key={e.id} event={e} onOpen={onOpenDay} showDate today={today} />
            ))}
          </ul>
        </Card>
      ) : null}

      {groups.length === 0 ? (
        <Card>
          <EmptyState art="calendar" title="Nothing coming up" body="No bills, pay or statements are expected in the next three months." />
        </Card>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="card cal-group" data-group={g.key} aria-labelledby={`cal-group-${g.key}`}>
            <h2 className="card-title cal-group-title" id={`cal-group-${g.key}`}>
              {GROUP_TITLE[g.key]}
            </h2>
            {g.days.map(([date, list]) => (
              <div key={date} className="cal-list-day" data-date={date}>
                <div className="cal-list-day-head">
                  <h3 className="cal-list-day-title">
                    {formatWeekdayShort(date)}
                    {g.key !== "today" ? <span className="secondary"> · {relativeDays(date, today)}</span> : null}
                  </h3>
                  <Balance cents={balances.get(date)} firstNegative={date === firstNegative} />
                </div>
                <ul className="cal-rows" aria-label={`Items on ${formatWeekdayShort(date)}`}>
                  {list.map((e) => (
                    <Row key={e.id} event={e} onOpen={onOpenDay} today={today} />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))
      )}

      {cashError ? (
        <InlineState error={cashError} what="The balance projection" compact />
      ) : cash && cash.assumptions.length ? (
        <footer className="cal-assumptions">
          <p className="t-footnote">Balances are projected end-of-day chequing balances. They assume:</p>
          <ul>
            {cash.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </footer>
      ) : null}
    </div>
  );
}
