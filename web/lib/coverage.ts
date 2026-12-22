import { addDays, daysBetween, monthEnd, monthStart, shiftMonth } from "./format";
import type { Coverage, Period } from "./types";

/** A statement normally arrives within this many days of the previous one ending. */
export const STATEMENT_GRACE_DAYS = 35;

export interface CoverageStatus {
  accountId: string;
  name: string;
  lastEnd: string | null;
  gaps: Period[];
  /** Days since the last statement ended. */
  daysSince: number | null;
  /** True when the next statement is overdue and the API hasn't already listed that stretch as missing. */
  stale: boolean;
  /** Missing gaps plus an overdue statement. */
  issues: number;
  firstStart: string | null;
}

export function coverageStatus(c: Coverage, today: string): CoverageStatus {
  const byStart = (a: Period, b: Period) => (a.start < b.start ? -1 : 1);
  const gaps = [...(c.missing_periods ?? [])].sort(byStart);
  const lastEnd = c.last_statement_end;
  const daysSince = lastEnd ? daysBetween(lastEnd, today) : null;
  const tailListed = !!lastEnd && gaps.some((g) => g.end >= lastEnd && g.start >= lastEnd);
  const stale = daysSince !== null && daysSince > STATEMENT_GRACE_DAYS && !tailListed;
  return {
    accountId: String(c.account_id),
    name: c.name,
    lastEnd,
    gaps,
    daysSince,
    stale,
    issues: gaps.length + (stale || !lastEnd ? 1 : 0),
    firstStart: c.first_statement_start,
  };
}

export type CellState = "covered" | "partial" | "missing" | "overdue" | "pending" | "none";

export interface MonthCell {
  month: string;
  state: CellState;
  detail: string;
}

/** One cell per month for the last `count` months up to and including today's month. */
export function coverageCells(s: CoverageStatus, today: string, count = 12): MonthCell[] {
  const thisMonth = today.slice(0, 7);
  const cells: MonthCell[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const m = shiftMonth(thisMonth, -i);
    const start = monthStart(m);
    const end = monthEnd(m);
    const gap = s.gaps.find((g) => g.start <= end && g.end >= start);
    let state: CellState;
    if (s.firstStart && end < s.firstStart) state = "none";
    else if (s.lastEnd && start <= s.lastEnd && s.lastEnd < end) state = "partial";
    else if (gap) state = "missing";
    else if (s.lastEnd && end <= s.lastEnd) state = "covered";
    else if (s.lastEnd && today <= addDays(s.lastEnd, STATEMENT_GRACE_DAYS)) state = "pending";
    else if (m === thisMonth) state = "pending";
    else state = "overdue";
    const detail =
      state === "covered"
        ? "Statement imported"
        : state === "partial"
          ? `Covered through the ${Number(s.lastEnd!.slice(8, 10))}${ordinal(Number(s.lastEnd!.slice(8, 10)))}`
          : state === "missing"
            ? "Statement missing"
            : state === "overdue"
              ? "No statement imported yet"
              : state === "none"
                ? "Before the first statement"
                : "Statement not due yet";
    cells.push({ month: m, state, detail });
  }
  return cells;
}

function ordinal(n: number) {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}
