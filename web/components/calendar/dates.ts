// Calendar arithmetic on ISO days (UTC calendar days, like lib/format.ts).
// Weeks start on Sunday (en-CA).

import { addDays, monthEnd, monthStart, parseDay, shiftMonth } from "@/lib/format";

const LOCALE = "en-CA";

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (iso: string) => parseDay(iso).getUTCDay();

export interface MonthGridRange {
  month: string;
  from: string; // first Sunday on the grid
  to: string; // last Saturday on the grid
  days: string[];
}

export function monthGrid(month: string): MonthGridRange {
  const first = monthStart(month);
  const last = monthEnd(month);
  const from = addDays(first, -weekday(first));
  const to = addDays(last, 6 - weekday(last));
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return { month, from, to, days };
}

/** Months you can page to: a year either side. */
export function monthBounds(today: string) {
  const m = today.slice(0, 7);
  return { min: shiftMonth(m, -12), max: shiftMonth(m, 12) };
}

const longDayFmt = new Intl.DateTimeFormat(LOCALE, { month: "long", day: "numeric", timeZone: "UTC" });
const weekdayLongFmt = new Intl.DateTimeFormat(LOCALE, {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const weekdayShortFmt = new Intl.DateTimeFormat(LOCALE, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** "December 1" */
export const formatMonthDay = (iso: string) => longDayFmt.format(parseDay(iso));
/** "Tuesday, December 1, 2026" */
export const formatWeekdayLong = (iso: string) => weekdayLongFmt.format(parseDay(iso));
/** "Tue, Dec 1" */
export const formatWeekdayShort = (iso: string) => weekdayShortFmt.format(parseDay(iso)).replace(/\./g, "");

const wdShort = new Intl.DateTimeFormat(LOCALE, { weekday: "short", timeZone: "UTC" });
const wdNarrow = new Intl.DateTimeFormat(LOCALE, { weekday: "narrow", timeZone: "UTC" });
const wdLong = new Intl.DateTimeFormat(LOCALE, { weekday: "long", timeZone: "UTC" });
// 2023-01-01 was a Sunday.
const WEEK = Array.from({ length: 7 }, (_, i) => parseDay(`2023-01-0${i + 1}`));
export const WEEKDAYS = WEEK.map((d) => ({
  short: wdShort.format(d).replace(".", ""),
  narrow: wdNarrow.format(d),
  long: wdLong.format(d),
}));

export const dayOfMonth = (iso: string) => Number(iso.slice(8, 10));
