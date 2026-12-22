"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { IconChevronLeft, IconChevronRight } from "@/components/Icons";
import { addDays, formatMoney, formatMonth, monthEnd, monthOf, shiftMonth } from "@/lib/format";
import { springFast } from "@/lib/motion";
import { dayLabel, heatByDay, HEAT_LEVELS, netCents, shortMoney } from "./data";
import { dayOfMonth, monthBounds, monthGrid, WEEKDAYS, weekday } from "./dates";
import { eventColors, KindMarker } from "./parts";
import type { CalendarEvent } from "./types";

const MAX_LINES = 3;
const MAX_DOTS = 4;

function DayCell({
  date,
  events,
  month,
  today,
  heat,
  tabbable,
  onOpen,
  onKey,
  setRef,
}: {
  date: string;
  events: CalendarEvent[];
  month: string;
  today: string;
  /** Money out that day and its shade (1..5), when there is any. */
  heat: { out: number; level: number } | undefined;
  tabbable: boolean;
  onOpen: (date: string) => void;
  onKey: (e: KeyboardEvent<HTMLButtonElement>, date: string) => void;
  setRef: (date: string, el: HTMLButtonElement) => () => void;
}) {
  const net = netCents(events);
  const outside = monthOf(date) !== month;
  const isToday = date === today;
  const cls = [
    "cal-day",
    outside ? "is-outside" : "",
    isToday ? "is-today" : "",
    date < today ? "is-past" : "",
    events.length ? "has-items" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const level = !outside && heat ? heat.level : 0;
  const extraLines = events.length - MAX_LINES;
  const extraDots = events.length - MAX_DOTS;
  return (
    <button
      ref={(el) => (el ? setRef(date, el) : undefined)}
      type="button"
      className={cls}
      data-date={date}
      data-count={events.length}
      data-heat={level || undefined}
      aria-label={dayLabel(date, events)}
      aria-describedby={level ? `cal-heat-${date}` : undefined}
      aria-current={isToday ? "date" : undefined}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => onOpen(date)}
      onKeyDown={(e) => onKey(e, date)}
    >
      {level && heat ? (
        <span id={`cal-heat-${date}`} className="sr-only">
          {`Money out ${formatMoney(heat.out)}, shade ${level} of ${HEAT_LEVELS}`}
        </span>
      ) : null}
      <span className="cal-day-num" aria-hidden="true">
        {dayOfMonth(date)}
      </span>
      {events.length ? (
        <>
          <span className="cal-day-lines" aria-hidden="true">
            {events.slice(0, extraLines > 0 ? MAX_LINES - 1 : MAX_LINES).map((e) => (
              <span key={e.id} className="cal-line" data-kind={e.kind}>
                <KindMarker kind={e.kind} size={8} color={eventColors(e).color} />
                <span className="cal-line-title">{e.title}</span>
              </span>
            ))}
            {extraLines > 0 ? <span className="cal-line cal-more">+{extraLines + 1} more</span> : null}
          </span>
          <span className="cal-day-dots" aria-hidden="true">
            {events.slice(0, extraDots > 0 ? MAX_DOTS - 1 : MAX_DOTS).map((e) => (
              <KindMarker key={e.id} kind={e.kind} size={7} color={eventColors(e).color} />
            ))}
            {extraDots > 0 ? <span className="cal-more">+{extraDots + 1}</span> : null}
          </span>
        </>
      ) : null}
      {net !== 0 ? (
        <span className={`cal-day-net ${net > 0 ? "is-in" : ""}`} aria-hidden="true">
          <span className="cal-net-full">{formatMoney(net, { sign: net > 0 ? "always" : "auto" })}</span>
          <span className="cal-net-compact">{shortMoney(net)}</span>
        </span>
      ) : null}
    </button>
  );
}

export function MonthGrid({
  month,
  today,
  byDate,
  loading,
  onMonthChange,
  onOpenDay,
}: {
  month: string;
  today: string;
  byDate: Map<string, CalendarEvent[]>;
  loading: boolean;
  onMonthChange: (month: string) => void;
  onOpenDay: (date: string) => void;
}) {
  const reduce = useReducedMotion();
  const grid = useMemo(() => monthGrid(month), [month]);
  const bounds = monthBounds(today);
  const [dir, setDir] = useState(0);
  const [focused, setFocused] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const wantFocus = useRef<string | null>(null);

  const thisMonth = monthOf(today);
  const fallback = month === thisMonth ? today : `${month}-01`;
  const active = focused && monthOf(focused) === month ? focused : fallback;

  useEffect(() => {
    const target = wantFocus.current;
    if (!target) return;
    const el = refs.current.get(target);
    if (el) {
      wantFocus.current = null;
      el.focus();
    }
  }, [active, month]);

  const go = (next: string) => {
    if (next < bounds.min || next > bounds.max || next === month) return;
    setDir(next > month ? 1 : -1);
    onMonthChange(next);
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekday(date),
      End: 6 - weekday(date),
    };
    let next: string | null = null;
    if (e.key in step) next = addDays(date, step[e.key]);
    else if (e.key === "PageUp") next = `${shiftMonth(monthOf(date), -1)}-${date.slice(8)}`;
    else if (e.key === "PageDown") next = `${shiftMonth(monthOf(date), 1)}-${date.slice(8)}`;
    if (!next) return;
    e.preventDefault();
    // Paging from the 31st into a shorter month lands on its last day.
    if (monthOf(addDays(next, 0)) !== next.slice(0, 7)) next = monthEnd(next.slice(0, 7));
    const nextMonth = monthOf(next);
    if (nextMonth < bounds.min || nextMonth > bounds.max) return;
    wantFocus.current = next;
    setFocused(next);
    if (nextMonth !== month) go(nextMonth);
  };

  // Only forget a button that is still the one registered for its date.
  const setRef = (date: string, el: HTMLButtonElement) => {
    refs.current.set(date, el);
    return () => {
      if (refs.current.get(date) === el) refs.current.delete(date);
    };
  };
  const heat = useMemo(() => heatByDay(grid.days.filter((d) => monthOf(d) === month), byDate), [grid.days, month, byDate]);

  return (
    <div className="cal-month" data-month={month}>
      <div className="cal-month-bar">
        <h2 className="cal-month-title" aria-live="polite">
          {formatMonth(month)}
        </h2>
        <div className="cal-month-nav">
          <button
            type="button"
            className="btn cal-today-btn"
            onClick={() => {
              go(thisMonth);
              setFocused(today);
            }}
            disabled={month === thisMonth}
          >
            Today
          </button>
          <button
            type="button"
            className="icon-btn is-small"
            aria-label="Previous month"
            onClick={() => go(shiftMonth(month, -1))}
            disabled={month <= bounds.min}
          >
            <IconChevronLeft size={18} />
          </button>
          <button
            type="button"
            className="icon-btn is-small"
            aria-label="Next month"
            onClick={() => go(shiftMonth(month, 1))}
            disabled={month >= bounds.max}
          >
            <IconChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="cal-weekdays" aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <span key={w.long}>
            <span className="cal-wd-short">{w.short}</span>
            <span className="cal-wd-narrow">{w.narrow}</span>
          </span>
        ))}
      </div>

      <div className="cal-grid-wrap">
        <motion.div
          key={month}
          className="cal-grid"
          role="group"
          aria-label={`${formatMonth(month)}. Use the arrow keys to move between days.`}
          aria-busy={loading || undefined}
          // The next month arrives from the right, the previous from the left; a spring, so
          // paging again mid-flight carries on from where the grid is. Reduced motion cross-fades.
          initial={reduce ? { opacity: 0 } : { opacity: 0, x: `${dir * 32}%` }}
          animate={{ opacity: 1, x: "0%" }}
          transition={springFast}
        >
          {grid.days.map((d) => (
            <DayCell
              key={d}
              date={d}
              events={byDate.get(d) ?? []}
              heat={heat.get(d)}
              month={month}
              today={today}
              tabbable={d === active}
              onOpen={onOpenDay}
              onKey={onKey}
              setRef={setRef}
            />
          ))}
        </motion.div>
      </div>

      <div className="cal-legend">
        <span className="cal-legend-note">Shaded by money going out that day</span>
        <span className="cal-legend-scale">
          <span>Less</span>
          <span className="cal-legend-swatches" aria-hidden="true">
            {Array.from({ length: HEAT_LEVELS }, (_, i) => (
              <i key={i} data-heat={i + 1} />
            ))}
          </span>
          <span>More</span>
        </span>
      </div>
    </div>
  );
}
