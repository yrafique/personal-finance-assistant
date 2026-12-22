"use client";

import Link from "next/link";
import { useMemo, type CSSProperties } from "react";
import { Card, InlineState, Money } from "@/components/ui";
import { addDays, formatDay, monthOf, todayISO } from "@/lib/format";
import { dayLabel, groupByDate, netCents, orderEvents, shortMoney, useCalendarEvents, useCashflow } from "./data";
import { dayOfMonth, WEEKDAYS, weekday } from "./dates";
import { eventColors, KIND_VISUAL } from "./parts";
import "./calendar.css";

const DAYS = 7;
const WARN_AHEAD = 30;

/** Overview widget: the coming week at a glance, and a warning if chequing is headed below zero. */
export function CalendarNextDays() {
  const today = todayISO();
  const to = addDays(today, DAYS - 1);
  const { data, error, mutate } = useCalendarEvents(today, to);
  const cash = useCashflow(addDays(today, WARN_AHEAD));

  const { days, inflow, outflow } = useMemo(() => {
    const byDate = groupByDate(orderEvents(data ?? []));
    const days = Array.from({ length: DAYS }, (_, i) => {
      const d = addDays(today, i);
      return { date: d, events: byDate.get(d) ?? [] };
    });
    let inflow = 0;
    let outflow = 0;
    for (const e of data ?? []) {
      if (e.amount_cents === null) continue;
      if (e.amount_cents > 0) inflow += e.amount_cents;
      else outflow += e.amount_cents;
    }
    return { days, inflow, outflow };
  }, [data, today]);

  const negative = cash.data?.first_negative_date ?? null;
  const year = Number(today.slice(0, 4));

  return (
    <Card
      className="cal-next"
      title="Next 7 days"
      subtitle="Pay, bills and card payments expected"
      action={
        <Link href="/calendar?view=list" className="btn btn-plain">
          Calendar
        </Link>
      }
    >
      {error ? (
        <InlineState error={error} what="The calendar" onRetry={() => mutate()} compact />
      ) : (
        // The strip renders at once (the dates are known); only the dots and amounts wait
        // for the calendar, so the card keeps its height when they arrive.
        <div aria-busy={!data || undefined}>
          <ul className="cal-next-strip" aria-label="Next 7 days">
            {days.map(({ date, events }) => {
              const net = netCents(events);
              return (
                <li key={date} style={{ display: "contents" }}>
                  <Link
                    href={`/calendar?month=${monthOf(date)}&day=${date}`}
                    className={`cal-next-day ${date === today ? "is-today" : ""}`}
                    aria-label={data ? dayLabel(date, events) : formatDay(date, year)}
                  >
                    <span className="cal-next-wd" aria-hidden="true">
                      {date === today ? "Today" : WEEKDAYS[weekday(date)].short}
                    </span>
                    <span className="cal-next-num" aria-hidden="true">
                      {dayOfMonth(date)}
                    </span>
                    <span className="cal-next-dots" aria-hidden="true">
                      {events.slice(0, 4).map((e) => {
                        const { icon: Glyph } = KIND_VISUAL[e.kind];
                        const { color, on } = eventColors(e);
                        return (
                          <span
                            key={e.id}
                            className="cat-icon is-round cal-next-icon"
                            style={{ "--cat-size": "17px", "--cat-color": color, "--cat-on": on } as CSSProperties}
                          >
                            <Glyph size={10} strokeWidth={2.4} />
                          </span>
                        );
                      })}
                    </span>
                    <span className={`cal-next-net ${net > 0 ? "is-in" : ""}`} aria-hidden="true">
                      {!data ? <span className="skeleton-text">−$00</span> : net ? shortMoney(net) : " "}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="cal-next-foot">
            <span>
              In {data ? <Money cents={inflow} /> : <span className="skeleton-text">$0,000.00</span>}
            </span>
            <span>
              Out {data ? <Money cents={Math.abs(outflow)} /> : <span className="skeleton-text">$0,000.00</span>}
            </span>
            {negative ? (
              <span className="is-warn">Chequing projected below $0 on {formatDay(negative, year)}</span>
            ) : null}
          </p>
        </div>
      )}
    </Card>
  );
}
