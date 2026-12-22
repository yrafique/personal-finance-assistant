// Formatting for money, dates and months. Every date string from the API is an
// ISO calendar date (YYYY-MM-DD) and is treated as a UTC calendar day, so no
// time-zone shift can move a transaction to the previous day.

export const MINUS = "−";
const LOCALE = "en-CA";

const moneyFormats = new Map<string, Intl.NumberFormat>();

function moneyFormat(currency: string, compact: boolean, wholeDollars: boolean) {
  const key = `${currency}|${compact}|${wholeDollars}`;
  let f = moneyFormats.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(LOCALE, {
        style: "currency",
        currency,
        currencyDisplay: "narrowSymbol",
        notation: compact ? "compact" : "standard",
        maximumFractionDigits: compact ? 1 : wholeDollars ? 0 : 2,
        minimumFractionDigits: compact || wholeDollars ? 0 : 2,
      });
    } catch {
      f = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    moneyFormats.set(key, f);
  }
  return f;
}

export type SignMode = "auto" | "always" | "never";

export interface MoneyOptions {
  currency?: string;
  /** auto: minus only; always: + or −; never: magnitude only. */
  sign?: SignMode;
  compact?: boolean;
  wholeDollars?: boolean;
}

/** Formats integer cents as money with a real minus sign (U+2212). */
export function formatMoney(cents: number, opts: MoneyOptions = {}): string {
  const { currency = "CAD", sign = "auto", compact = false, wholeDollars = false } = opts;
  const value = Math.abs(cents) / 100;
  const body = moneyFormat(currency, compact, wholeDollars).format(value);
  if (sign === "never" || cents === 0) return body;
  if (cents < 0) return MINUS + body;
  return sign === "always" ? "+" + body : body;
}

const intFormat = new Intl.NumberFormat(LOCALE);
export function formatCount(n: number): string {
  return intFormat.format(n);
}

export function formatPercent(fraction: number, digits = 0): string {
  const pct = (fraction * 100).toFixed(digits);
  return `${pct.replace("-", MINUS)}%`;
}

// ---------------------------------------------------------------- dates

export function parseDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function toISODay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Today's calendar date. NEXT_PUBLIC_TODAY pins it (used by the mock fixtures and tests). */
export function todayISO(): string {
  const pinned = process.env.NEXT_PUBLIC_TODAY;
  if (pinned && /^\d{4}-\d{2}-\d{2}$/.test(pinned)) return pinned;
  const now = new Date();
  const local = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  return toISODay(local);
}

const dayFmt = new Intl.DateTimeFormat(LOCALE, { month: "short", day: "numeric", timeZone: "UTC" });
const dayYearFmt = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Nov 27", or "Nov 27, 2025" when the year differs from `refYear`. */
export function formatDay(iso: string | null | undefined, refYear?: number): string {
  if (!iso) return "—";
  const d = parseDay(iso);
  if (refYear !== undefined && d.getUTCFullYear() === refYear) return dayFmt.format(d);
  return dayYearFmt.format(d);
}

export function formatDayLong(iso: string | null | undefined): string {
  if (!iso) return "—";
  return dayYearFmt.format(parseDay(iso));
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((parseDay(toISO).getTime() - parseDay(fromISO).getTime()) / 86_400_000);
}

export function addDays(iso: string, days: number): string {
  const d = parseDay(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODay(d);
}

/** "today", "tomorrow", "in 5 days", "3 days ago". */
export function relativeDays(iso: string, today: string): string {
  const n = daysBetween(today, iso);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

// ---------------------------------------------------------------- months (YYYY-MM)

export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

export function monthStart(month: string): string {
  return `${month}-01`;
}

export function monthEnd(month: string): string {
  return addDays(`${shiftMonth(month, 1)}-01`, -1);
}

const monthLongFmt = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" });
const monthNameFmt = new Intl.DateTimeFormat(LOCALE, { month: "long", timeZone: "UTC" });
const monthShortFmt = new Intl.DateTimeFormat(LOCALE, { month: "short", timeZone: "UTC" });

export function formatMonth(month: string): string {
  return monthLongFmt.format(parseDay(`${month}-01`));
}

export function formatMonthName(month: string): string {
  return monthNameFmt.format(parseDay(`${month}-01`));
}

export function formatMonthShort(month: string): string {
  return monthShortFmt.format(parseDay(`${month}-01`)).replace(".", "");
}

export function isValidMonth(m: string | null | undefined): m is string {
  return !!m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

/** Confidence may arrive as 0–1 or 0–100. Returns 0–1, or null. */
export function normalizeConfidence(c: number | null | undefined): number | null {
  if (c === null || c === undefined || Number.isNaN(c)) return null;
  return c > 1 ? c / 100 : c;
}
