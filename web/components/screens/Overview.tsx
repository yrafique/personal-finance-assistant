"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, type ReactNode } from "react";
import { BarList } from "@/components/BarList";
import {
  IconAlert,
  IconArrowDown,
  IconArrowUp,
  IconCardPay,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconFileMissing,
  IconInfo,
  IconMoneyIn,
  IconMoneyOut,
  IconNewMerchant,
  IconPriceUp,
  IconReview,
  IconScale,
  IconSpike,
  IconUnusual,
  IconWarning,
} from "@/components/Icons";
import { CalendarNextDays } from "@/components/calendar/NextDays";
import { MonthPicker } from "@/components/MonthPicker";
import { Page } from "@/components/Page";
import { Badge, Card, EmptyState, InlineState, Money, PageHeader, Skeleton, SkeletonRows } from "@/components/ui";
import { AccountGlyph, accountKind, cardGradients } from "@/components/viz/AccountGlyph";
import { CategoryChip } from "@/components/viz/CategoryIcon";
import { CountUpMoney } from "@/components/viz/CountUp";
import { Monogram } from "@/components/viz/Monogram";
import { Rings } from "@/components/viz/Ring";
import { Sparkline } from "@/components/viz/Sparkline";
import { coverageStatus, STATEMENT_GRACE_DAYS } from "@/lib/coverage";
import { monthIncome, monthSpent, spendIsNegative, spentByCategory, spentTotal } from "@/lib/flows";
import {
  addDays,
  daysBetween,
  formatCount,
  formatDay,
  formatMonth,
  formatMonthName,
  formatMonthShort,
  formatPercent,
  monthEnd,
  monthOf,
  relativeDays,
  shiftMonth,
  todayISO,
} from "@/lib/format";
import {
  isPartialMonth,
  lastCompleteMonth,
  useAccounts,
  useAnomalies,
  useCoverage,
  useMonths,
  useRecurring,
  usePeriodSpend,
  useReviewQueue,
  useSelectedMonth,
  useSummary,
  sameDaysLastMonth,
  type PeriodSpend,
} from "@/lib/hooks";
import { isCard, utilLevel, utilization, UTIL_WARN, type UtilLevel } from "@/lib/accounts";
import type { Account, Anomaly, Coverage, MonthTotal, Summary } from "@/lib/types";
import "./overview.css";

const TREND_HEIGHT = 300;

/** The trend's legend and box at final size, shown while Recharts loads (nothing moves when it lands). */
function TrendPlaceholder() {
  return (
    <figure style={{ margin: 0 }} aria-hidden="true">
      <div className="legend" style={{ marginBottom: 10 }}>
        <span className="legend-item">
          <i className="legend-swatch" style={{ background: "var(--chart-income)" }} /> Income
        </span>
        <span className="legend-item">
          <i className="legend-swatch" style={{ background: "var(--chart-spend)" }} /> Spent
        </span>
      </div>
      <div className="chart-wrap ov-chart-placeholder" style={{ height: TREND_HEIGHT }} />
    </figure>
  );
}

// Recharts is the heaviest thing on this screen: load it after the numbers, in its own chunk.
const TrendChart = dynamic(() => import("@/components/TrendChart").then((m) => m.TrendChart), {
  ssr: false,
  loading: () => <TrendPlaceholder />,
});

function severityClass(s: string) {
  const v = s.toLowerCase();
  if (v === "high" || v === "critical") return "sev-high";
  if (v === "medium" || v === "warning") return "sev-medium";
  return "sev-low";
}

function SeverityIcon({ severity }: { severity: string }) {
  const c = severityClass(severity);
  if (c === "sev-high") return <IconAlert size={17} />;
  if (c === "sev-medium") return <IconWarning size={17} />;
  return <IconInfo size={17} />;
}

const severityLabel = (s: string) => {
  const c = severityClass(s);
  return c === "sev-high" ? "Needs attention" : c === "sev-medium" ? "Unusual" : "For your information";
};

/** The API also sends the anomaly's category (and month) beyond the shared type. */
type AnomalyRow = Anomaly & { category?: string | null };

/** A glyph for what kind of thing was flagged; the severity tints its tile. */
function KindGlyph({ a }: { a: AnomalyRow }) {
  const k = a.kind.toLowerCase();
  if (k.includes("duplicate")) return <IconCopy size={16} />;
  if (k.includes("spike")) return <IconSpike size={16} />;
  if (k.includes("price")) return <IconPriceUp size={16} />;
  if (k.includes("new") || /^first charge/i.test(a.message)) return <IconNewMerchant size={16} />;
  if (k.includes("unusual") || k.includes("large")) return <IconUnusual size={16} />;
  return <SeverityIcon severity={a.severity} />;
}

function anomalyHref(a: AnomalyRow): string {
  const month = monthOf(a.posted_date);
  // A category spike is about a whole category, not one transaction: open that category.
  if ((a.txn_id === null || a.txn_id === undefined) && a.category) {
    return `/spending?month=${month}&category=${encodeURIComponent(a.category)}`;
  }
  const focus = a.txn_id === null || a.txn_id === undefined ? "" : `&focus=${encodeURIComponent(String(a.txn_id))}`;
  return `/transactions?month=${month}${a.merchant ? `&q=${encodeURIComponent(a.merchant)}` : ""}${focus}`;
}

function AnomalyList({ items, limit = 5 }: { items: AnomalyRow[]; limit?: number }) {
  const rank = (a: Anomaly) => (severityClass(a.severity) === "sev-high" ? 0 : severityClass(a.severity) === "sev-medium" ? 1 : 2);
  const sorted = [...items].sort((a, b) => rank(a) - rank(b) || (a.posted_date < b.posted_date ? 1 : -1)).slice(0, limit);
  const year = Number(todayISO().slice(0, 4));
  return (
    <ul className="alert-list ov-alerts">
      {sorted.map((a, i) => (
        // Spikes have no transaction id and duplicates share a merchant: build the key from
        // every stable field, with the position as the tie-breaker.
        <li key={`${a.kind}|${a.txn_id ?? ""}|${a.category ?? ""}|${a.merchant ?? ""}|${a.posted_date}|${a.amount_cents}|${i}`}>
          <div className={`alert-item ${severityClass(a.severity)}`}>
            <span className="alert-icon" aria-hidden="true">
              <KindGlyph a={a} />
            </span>
            <div>
              <Link href={anomalyHref(a)}>{a.message}</Link>
              <p className="alert-meta">
                <span>{severityLabel(a.severity)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatDay(a.posted_date, year)}</span>
                <span aria-hidden="true">·</span>
                <Money cents={a.amount_cents} tone="inflow" />
                {a.category ? <CategoryChip name={a.category} className="ov-alert-chip" /> : null}
              </p>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** What the hero's last cell compares this month's spending with. */
interface Comparison {
  /** "September", or "Oct 1–28" for a month in progress. */
  label: string;
  /** Foot text after "more"/"less": "than all of September", "than Oct 1–28". */
  foot: string;
  /** Spending in the comparison period; undefined while it loads, null when there is none. */
  spent: number | null | undefined;
}

function comparisonFor(month: string, prevTotals: MonthTotal | undefined, partial: PeriodSpend | undefined, partialError: unknown): Comparison {
  const prevMonth = shiftMonth(month, -1);
  const same = sameDaysLastMonth(month);
  if (same) {
    const fullMonth = same.through === monthEnd(prevMonth);
    const span = fullMonth ? `all of ${formatMonthName(prevMonth)}` : `${formatMonthShort(prevMonth)} 1–${Number(same.through.slice(8))}`;
    return {
      label: fullMonth ? formatMonthName(prevMonth) : span,
      foot: `than ${span}`,
      spent: partial ? partial.total : partialError ? null : undefined,
    };
  }
  return {
    label: formatMonthName(prevMonth),
    foot: `than all of ${formatMonthName(prevMonth)}`,
    spent: prevTotals ? monthSpent(prevTotals) : null,
  };
}

function Placeholder({ text }: { text: string }) {
  return (
    <span className="skeleton-text" aria-hidden="true">
      {text}
    </span>
  );
}

/** The 12 months ending with `month`, oldest first (for the tiles' sparklines). */
function trailing(series: MonthTotal[] | undefined, month: string | null): MonthTotal[] {
  if (!series || !month) return [];
  return [...series]
    .filter((m) => m.month <= month)
    .sort((a, b) => (a.month < b.month ? -1 : 1))
    .slice(-12);
}

/** A stat tile: a tinted glyph, the label, the figure, a foot line and a small picture that keeps its space. */
function Kpi({
  tone,
  glyph,
  label,
  value,
  foot,
  viz,
  testId,
}: {
  tone: "income" | "spend" | "compare";
  glyph: ReactNode;
  label: ReactNode;
  value: ReactNode;
  foot?: ReactNode;
  viz: ReactNode;
  testId?: string;
}) {
  return (
    <div className={`card ov-kpi is-${tone}`} data-testid={testId}>
      <p className="stat-label ov-kpi-label">
        <span className="ov-glyph" aria-hidden="true">
          {glyph}
        </span>
        <span>{label}</span>
      </p>
      <p className="stat-value">{value}</p>
      {foot ? <p className="stat-foot">{foot}</p> : null}
      <div className="ov-kpi-viz">{viz}</div>
    </div>
  );
}

/**
 * The month at a glance: net on a gradient card (the screen's one bold element),
 * then income, spending and the comparison with last month as quiet tiles. The same
 * elements render while loading (placeholder text in the real line boxes), so the
 * numbers land in place and nothing below moves.
 */
function Hero({
  month,
  summary,
  compare,
  isCurrent,
  series,
}: {
  month: string | null;
  summary: Summary | null;
  compare: Comparison | null;
  isCurrent: boolean;
  series: MonthTotal[] | undefined;
}) {
  const trail = useMemo(() => trailing(series, month), [series, month]);
  const ready = !!summary && !!compare;
  const spent = summary ? spentTotal(summary) : 0;
  const neg = summary ? spendIsNegative(summary) : false;
  // Fall back to vs_prev when the month list lacks the previous month (finished months only).
  const delta =
    !summary || !compare
      ? null
      : compare.spent !== null && compare.spent !== undefined
        ? spent - compare.spent
        : compare.spent === null && !isCurrent && summary.vs_prev
          ? neg
            ? -summary.vs_prev.spend_delta_cents
            : summary.vs_prev.spend_delta_cents
          : null;
  const prevSpent = delta === null ? null : spent - delta;
  const ratio = prevSpent && prevSpent > 0 ? spent / prevSpent : null;
  const txCount = summary ? summary.by_category.reduce((s, c) => s + c.count, 0) : 0;
  const net = summary?.net_cents ?? 0;
  const pending = !compare || compare.spent === undefined;

  const netLabel = month ? (isCurrent ? "Net so far this month" : `Net for ${formatMonthName(month)}`) : <Placeholder text="Net for this month" />;

  return (
    <section
      className="hero ov-hero stagger"
      aria-label={summary ? `${formatMonth(summary.month)} at a glance` : "Loading this month"}
      aria-busy={ready ? undefined : true}
    >
      <div className="card card-hero ov-net">
        <div className="ov-net-main">
          <p className="stat-label">{netLabel}</p>
          <p className="hero-value">{summary ? <CountUpMoney cents={net} sign="always" /> : <Placeholder text="+$0,000.00" />}</p>
          <p className="stat-foot">
            {summary ? net >= 0 ? "Kept after spending" : "More went out than came in" : <Placeholder text="Kept after spending" />}
          </p>
        </div>
        <div className="ov-net-trend" aria-hidden="true">
          <Sparkline
            values={trail.map((m) => m.net_cents)}
            width={168}
            height={48}
            color="rgba(255, 255, 255, 0.95)"
            ringColor="rgba(255, 255, 255, 0.35)"
          />
          <span className="ov-net-caption">Net, last {trail.length > 1 ? trail.length : 12} months</span>
        </div>
      </div>

      <Kpi
        tone="income"
        glyph={<IconMoneyIn size={16} />}
        label="Income"
        value={summary ? <CountUpMoney cents={Math.abs(summary.income_cents)} /> : <Placeholder text="$0,000.00" />}
        viz={
          <>
            <Sparkline values={trail.map(monthIncome)} width={112} height={32} color="var(--c-income)" />
            <span className="ov-viz-caption is-spark" aria-hidden="true">
              {trail.length} mo
            </span>
          </>
        }
      />
      <Kpi
        tone="spend"
        glyph={<IconMoneyOut size={16} />}
        label="Spent"
        value={summary ? <CountUpMoney cents={spent} /> : <Placeholder text="$0,000.00" />}
        foot={summary ? `${txCount} transactions` : <Placeholder text="000 transactions" />}
        viz={
          <>
            <Sparkline values={trail.map(monthSpent)} width={112} height={32} color="var(--c-spend)" />
            <span className="ov-viz-caption is-spark" aria-hidden="true">
              {trail.length} mo
            </span>
          </>
        }
      />
      <Kpi
        tone="compare"
        testId="hero-compare"
        glyph={<IconScale size={16} />}
        label={compare ? `Spending vs ${compare.label}` : <Placeholder text="Spending vs last month" />}
        value={
          !ready || pending ? (
            <Placeholder text="$0,000.00" />
          ) : delta === null ? null : (
            <span className={`delta ${delta > 0 ? "is-up" : "is-down"}`}>
              {delta > 0 ? <IconArrowUp size={18} /> : <IconArrowDown size={18} />}
              <CountUpMoney cents={Math.abs(delta)} />
            </span>
          )
        }
        foot={
          !ready || pending ? (
            <Placeholder text={compare ? `less ${compare.foot}` : "less than last month"} />
          ) : delta === null ? (
            "No earlier month to compare"
          ) : (
            `${delta > 0 ? "more" : "less"} ${compare!.foot}`
          )
        }
        viz={
          <>
            <Rings rings={[{ value: ratio ?? 0, color: "var(--c-spend)" }]} size={36} stroke={6} />
            <span className="ov-viz-caption">
              {ratio !== null && compare ? (
                <>
                  <strong>{formatPercent(ratio)}</strong> of {compare.label}
                </>
              ) : !ready || pending ? (
                <Placeholder text="00% of last month" />
              ) : null}
            </span>
          </>
        }
      />
    </section>
  );
}

/** A small tinted tile that says what kind of notice this is. Decorative: the sentence says it. */
function NoticeGlyph({ tone, children }: { tone: "info" | "warning" | "critical" | "review"; children: ReactNode }) {
  return (
    <span className={`ov-notice-glyph is-${tone}`} aria-hidden="true">
      {children}
    </span>
  );
}

function Notices({ month, months }: { month: string | null; months: string[] }) {
  const review = useReviewQueue();
  const coverage = useCoverage();
  const accounts = useAccounts();
  const today = todayISO();
  const issues = (coverage.data ?? []).map((c) => coverageStatus(c, today)).reduce((s, c) => s + c.issues, 0);
  const n = review.data?.total ?? 0;
  const hot = (accounts.data ?? [])
    .map((a) => ({ a, u: utilization(a) }))
    .filter((x): x is { a: Account; u: number } => x.u !== null && x.u >= UTIL_WARN)
    .sort((x, y) => y.u - x.u);
  const newest = months[0];
  const partialNewest = newest && isPartialMonth(newest) ? newest : null;
  const lastFull = lastCompleteMonth(months);
  if (!n && !issues && !hot.length && !partialNewest) return null;
  return (
    <div className="notices stagger">
      {partialNewest && month === partialNewest && lastFull ? (
        <Link className="notice is-info" href={`/?month=${lastFull}`}>
          <NoticeGlyph tone="info">
            <IconClock size={15} />
          </NoticeGlyph>
          <span>
            <strong>{formatMonthName(partialNewest)} is still in progress</strong> and some accounts haven’t reported yet.{" "}
            {formatMonthName(lastFull)} is the last full month.
          </span>
          <IconChevronRight size={14} className="chev" />
        </Link>
      ) : partialNewest && month !== partialNewest ? (
        <Link className="notice is-info" href={`/?month=${partialNewest}`}>
          <NoticeGlyph tone="info">
            <IconClock size={15} />
          </NoticeGlyph>
          <span>
            <PartialMonthLine month={partialNewest} />
          </span>
          <IconChevronRight size={14} className="chev" />
        </Link>
      ) : null}
      {hot.map(({ a, u }) => (
        <Link key={String(a.id)} className={`notice is-${utilLevel(u)}`} href="/accounts" data-testid="util-warning">
          <NoticeGlyph tone={utilLevel(u) === "critical" ? "critical" : "warning"}>
            <IconCardPay size={15} />
          </NoticeGlyph>
          <span>
            <strong>{a.name}</strong> is at <strong>{formatPercent(u)}</strong> of its limit (
            <Money cents={Math.max(0, a.balance_cents ?? 0)} wholeDollars /> of <Money cents={a.credit_limit_cents!} wholeDollars />)
          </span>
          <IconChevronRight size={14} className="chev" />
        </Link>
      ))}
      {n ? (
        <Link className="notice" href="/review">
          <NoticeGlyph tone="review">
            <IconReview size={15} />
          </NoticeGlyph>
          <span>
            <strong>{formatCount(n)}</strong> {n === 1 ? "transaction needs" : "transactions need"} a second look
          </span>
          <IconChevronRight size={14} className="chev" />
        </Link>
      ) : null}
      {issues ? (
        <Link className="notice" href="/accounts">
          <NoticeGlyph tone="warning">
            <IconFileMissing size={15} />
          </NoticeGlyph>
          <span>
            <strong>{issues}</strong> {issues === 1 ? "statement is" : "statements are"} missing, so totals may be low
          </span>
          <IconChevronRight size={14} className="chev" />
        </Link>
      ) : null}
    </div>
  );
}

function PartialMonthLine({ month }: { month: string }) {
  const s = useSummary(month);
  return (
    <>
      <strong>{formatMonthName(month)} so far:</strong>{" "}
      {s.data ? (
        <>
          <Money cents={Math.abs(s.data.spend_cents)} /> spent, <Money cents={Math.abs(s.data.income_cents)} /> in. Still arriving.
        </>
      ) : (
        "still arriving."
      )}
    </>
  );
}

interface Freshness {
  id: string;
  name: string;
  account: Account;
  asOf: string | null;
  days: number | null;
  stale: boolean;
  gaps: Array<{ start: string; end: string }>;
}

function freshness(accounts: Account[], coverage: Coverage[], today: string): Freshness[] {
  const yearAgo = addDays(today, -365);
  return accounts
    .map((a) => {
      const c = coverage.find((x) => String(x.account_id) === String(a.id));
      const dates = [a.as_of, a.coverage_end, c?.last_statement_end].filter((d): d is string => !!d).sort();
      const asOf = dates.at(-1) ?? null;
      const days = asOf ? daysBetween(asOf, today) : null;
      const gaps = (c?.missing_periods ?? []).filter((g) => g.end >= yearAgo);
      const stale = (days === null || days > STATEMENT_GRACE_DAYS);
      return { id: String(a.id), name: a.name, account: a, asOf, days, stale, gaps };
    })
    .sort((x, y) => Number(y.stale) - Number(x.stale) || y.gaps.length - x.gaps.length || (x.days ?? 1e9) - (y.days ?? 1e9));
}

function DataFreshness() {
  const accounts = useAccounts();
  const coverage = useCoverage();
  const today = todayISO();
  const year = Number(today.slice(0, 4));
  const rows = useMemo(() => (accounts.data && coverage.data ? freshness(accounts.data, coverage.data, today) : null), [accounts.data, coverage.data, today]);
  // Cards wear the same wallet gradient as on Accounts.
  const grads = useMemo(
    () => cardGradients((accounts.data ?? []).filter((a) => accountKind(a) === "card").map((a) => String(a.id))),
    [accounts.data],
  );
  const flagged = rows?.filter((r) => r.stale || r.gaps.length).length ?? 0;
  return (
    <Card
      id="freshness"
      title="Data as of"
      subtitle={rows ? (flagged ? `${flagged} of ${rows.length} accounts are behind or have gaps` : "Every account is up to date") : "How current each account is"}
      action={<Link href="/accounts#coverage" className="btn btn-plain">Coverage</Link>}
    >
      {accounts.error || coverage.error ? (
        <InlineState error={accounts.error ?? coverage.error} what="Account freshness" onRetry={() => { void accounts.mutate(); void coverage.mutate(); }} compact />
      ) : !rows ? (
        <SkeletonRows rows={4} height={34} />
      ) : (
        <ul className="fresh-list">
          {rows.map((r) => {
            const tone = r.stale ? "is-stale" : r.gaps.length ? "is-gap" : "is-ok";
            return (
              <li key={r.id} className={`${tone} ov-fresh-row`} data-account-id={r.id}>
                <AccountGlyph a={r.account} gradient={grads.get(r.id)} size={32} />
                <span className="fresh-name">
                  <span>{r.name}</span>
                  {r.gaps.length ? (
                    <span className="fresh-gap">
                      {r.gaps.length === 1 ? "Gap" : `${r.gaps.length} gaps`}: {r.gaps.map((g) => `${formatDay(g.start, year)} – ${formatDay(g.end, year)}`).join(", ")}
                    </span>
                  ) : null}
                </span>
                <span className="fresh-date">
                  <span className="money">{r.asOf ? formatDay(r.asOf, year) : "Never"}</span>
                  <span className="t-footnote ov-fresh-status">
                    <span className="fresh-icon">{r.stale || r.gaps.length ? <IconWarning size={13} /> : <IconCheck size={13} />}</span>
                    {r.days === null ? "no data" : r.days === 0 ? "today" : `${r.days} ${r.days === 1 ? "day" : "days"} ago`}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

const UTIL_RING: Record<UtilLevel, string> = {
  ok: "var(--chart-income)",
  moderate: "var(--chart-spend)",
  high: "var(--warning)",
  critical: "var(--critical)",
};

/** A small ring of the limit in use (laps past 100%), exposed as a meter; the % is also in text beside it. */
function LimitRing({ a, u }: { a: Account; u: number | null }) {
  if (u === null) {
    return (
      <span className="ov-limit-ring is-unknown" role="img" aria-label={`${a.name} credit used: unknown, no balance reported yet`}>
        <Rings rings={[{ value: 0, color: "var(--c-neutral)" }]} size={36} stroke={5} />
      </span>
    );
  }
  const now = Math.round(u * 100);
  return (
    <span
      className="ov-limit-ring"
      role="meter"
      aria-label={`${a.name} credit used`}
      aria-valuemin={0}
      aria-valuemax={Math.max(100, now)}
      aria-valuenow={now}
      aria-valuetext={`${formatPercent(u)} of the limit used`}
    >
      <Rings rings={[{ value: u, color: UTIL_RING[utilLevel(u)] }]} size={36} stroke={5} />
    </span>
  );
}

function CardLimits() {
  const accounts = useAccounts();
  const cards = (accounts.data ?? []).filter((a) => isCard(a));
  // Cards with a limit; those without a reported balance go last, with an empty bar.
  const withLimit = cards
    .filter((a) => (a.credit_limit_cents ?? 0) > 0)
    .sort((a, b) => (utilization(b) ?? -1) - (utilization(a) ?? -1));
  const known = withLimit.filter((a) => utilization(a) !== null);
  const owed = known.reduce((s, a) => s + Math.max(0, a.balance_cents ?? 0), 0);
  const limit = known.reduce((s, a) => s + (a.credit_limit_cents ?? 0), 0);
  return (
    <Card
      id="card-limits"
      title="Card limits"
      subtitle={known.length ? <>{formatPercent(owed / limit)} of <Money cents={limit} wholeDollars /> in total limits used</> : "How much of each card’s limit is in use"}
      action={<Link href="/accounts" className="btn btn-plain">Accounts</Link>}
    >
      {accounts.error ? (
        <InlineState error={accounts.error} what="Cards" onRetry={() => accounts.mutate()} compact />
      ) : !accounts.data ? (
        <SkeletonRows rows={3} height={40} />
      ) : !withLimit.length ? (
        <EmptyState title="No card limits yet" body="Limits appear once a statement that prints one is imported." />
      ) : (
        <ul className="limit-list ov-limits">
          {withLimit.map((a) => {
            const u = utilization(a);
            const level = u === null ? null : utilLevel(u);
            const label = level === "critical" ? "Near the limit" : level === "high" ? "High" : null;
            return (
              <li key={String(a.id)} className="ov-limit">
                <LimitRing a={a} u={u} />
                <span className="ov-limit-body">
                  <span className="ov-limit-name">{a.name}</span>
                  <span className="money ov-limit-amt">
                    {a.balance_cents === null || a.balance_cents === undefined ? (
                      <span className="secondary">—</span>
                    ) : (
                      <Money cents={Math.max(0, a.balance_cents)} wholeDollars />
                    )}{" "}
                    <span className="secondary">of <Money cents={a.credit_limit_cents!} wholeDollars /></span>
                  </span>
                </span>
                {u === null ? (
                  <span className="util-text ov-limit-status is-unknown">
                    <span>
                      Usage unknown <span className="secondary">· no balance reported yet</span>
                    </span>
                  </span>
                ) : (
                  <span className={`util-text ov-limit-status is-${level}`}>
                    {label ? level === "critical" ? <IconAlert size={14} /> : <IconWarning size={14} /> : null}
                    <span>
                      <strong>{formatPercent(u)}</strong> used{label ? ` · ${label}` : ""}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
          {cards.length > withLimit.length ? (
            <li className="t-footnote secondary">
              {cards.length - withLimit.length} more {cards.length - withLimit.length === 1 ? "card has" : "cards have"} no limit on file.
            </li>
          ) : null}
        </ul>
      )}
    </Card>
  );
}

function ComingUp() {
  const { data, error, isLoading, mutate } = useRecurring();
  const today = todayISO();
  const { upcoming, late } = useMemo(() => {
    const bills = (data ?? []).filter((r) => r.active !== false && r.next_date && r.avg_cents < 0);
    const future = bills.filter((r) => r.next_date! >= today).sort((a, b) => (a.next_date! < b.next_date! ? -1 : 1));
    if (future.length) return { upcoming: future.slice(0, 5), late: false };
    // Nothing ahead usually means recent statements aren't imported yet: show what was last expected.
    const past = [...bills].sort((a, b) => (a.next_date! < b.next_date! ? 1 : -1));
    return { upcoming: past.slice(0, 5), late: past.length > 0 };
  }, [data, today]);
  return (
    <Card
      title="Coming up"
      subtitle={late ? "Expected, but not in your imported statements yet" : "Bills and subscriptions expected next"}
      action={<Link href="/recurring" className="btn btn-plain">All recurring</Link>}
    >
      {error ? (
        <InlineState error={error} what="Recurring charges" onRetry={() => mutate()} compact />
      ) : isLoading && !data ? (
        <SkeletonRows rows={4} height={36} />
      ) : upcoming.length === 0 ? (
        <EmptyState title="Nothing due soon" />
      ) : (
        <ul className="flow-list ov-upcoming">
          {upcoming.map((r, i) => (
            // One merchant can bill more than one amount (two plans at one provider): key on all of it.
            <li key={`${r.merchant}|${r.next_date}|${r.avg_cents}|${r.cadence}|${i}`}>
              <Monogram name={r.merchant} category={r.category} size={32} />
              <span className="ov-upcoming-text">
                <span className="ov-upcoming-name">{r.merchant}</span>
                <span className="secondary t-footnote">
                  {formatDay(r.next_date, Number(today.slice(0, 4)))} ·{" "}
                  {r.next_date! < today ? `expected ${relativeDays(r.next_date!, today)}` : relativeDays(r.next_date!, today)}
                </span>
              </span>
              <Money cents={Math.abs(r.avg_cents)} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Loaded or failed: either way its final size is known. */
const settled = (r: { data?: unknown; error?: unknown }) => r.data !== undefined || r.error !== undefined;

function WorthALook({ month }: { month: string | null }) {
  const anomalies = useAnomalies();
  const monthAnomalies = useMemo(
    () => (anomalies.data ?? []).filter((a) => month && a.posted_date.startsWith(month)),
    [anomalies.data, month],
  );
  const shownAnomalies = monthAnomalies.length ? monthAnomalies : (anomalies.data ?? []);
  return (
    <Card
      title="Worth a look"
      subtitle={
        monthAnomalies.length || !month || !anomalies.data
          ? "Unusual charges, duplicates and price changes"
          : `Nothing unusual in ${formatMonthName(month)}. The most recent:`
      }
      action={shownAnomalies.length ? <Badge tone="neutral">{shownAnomalies.length}</Badge> : undefined}
    >
      {anomalies.error ? (
        <InlineState error={anomalies.error} what="Unusual activity" onRetry={() => anomalies.mutate()} compact />
      ) : !anomalies.data ? (
        <SkeletonRows rows={3} height={40} />
      ) : anomalies.data.length === 0 ? (
        <EmptyState title="Nothing unusual" body="Charges look normal across your accounts." />
      ) : (
        <AnomalyList items={shownAnomalies} />
      )}
    </Card>
  );
}

export function OverviewScreen() {
  const { month, months, setMonth, monthsError, monthsLoading, retryMonths } = useSelectedMonth({ preferComplete: true });
  const monthTotals = useMonths();
  const summary = useSummary(month);

  const prevMonth = month ? shiftMonth(month, -1) : "";
  const prevTotals = monthTotals.data?.find((m) => m.month === prevMonth);
  const isCurrent = !!month && month === monthOf(todayISO());
  const same = sameDaysLastMonth(month);
  const partialPrev = usePeriodSpend(same?.prevMonth ?? null, same?.through ?? null);
  const compare = month ? comparisonFor(month, prevTotals, partialPrev.data, partialPrev.error) : null;
  const cats = summary.data ? spentByCategory(summary.data).filter((c) => c.spent > 0) : [];
  const spent = summary.data ? spentTotal(summary.data) : 0;

  // The notices sit right under the hero and their count is only known once these
  // answer (quickly). Everything below waits for them, so nothing on screen is pushed
  // down when they arrive. The slow sections (recurring, unusual activity)
  // stream in afterwards inside boxes that already have their final size.
  const review = useReviewQueue();
  const coverage = useCoverage();
  const accounts = useAccounts();
  const newest = months[0];
  const partialNewest = newest && isPartialMonth(newest) && month !== newest ? newest : null;
  const partialSummary = useSummary(partialNewest);
  const noticesReady =
    !!month && settled(review) && settled(coverage) && settled(accounts) && (!partialNewest || settled(partialSummary));

  const header = (
    <PageHeader
      title="Overview"
      subtitle={
        month
          ? isCurrent || isPartialMonth(month)
            ? `${formatMonth(month)}, month to date (partial)`
            : month === lastCompleteMonth(months)
              ? `${formatMonth(month)} · last full month`
              : formatMonth(month)
          : "Where your money goes"
      }
      actions={
        <MonthPicker
          month={month}
          months={months}
          onChange={setMonth}
          placeholder={monthsError || (!monthsLoading && !months.length) ? "No months" : "Loading…"}
        />
      }
    />
  );

  if (monthsError) {
    return (
      <Page className="overview">
        {header}
        <InlineState error={monthsError} what="Your months" onRetry={retryMonths} />
      </Page>
    );
  }

  if (!monthsLoading && months.length === 0) {
    return (
      <Page className="overview">
        {header}
        <Card>
          <EmptyState
            title="No transactions yet"
            body="Import a statement or connect a bank, and this page will show where your money goes."
          />
        </Card>
      </Page>
    );
  }

  return (
    <Page className="overview">
      {header}

      {summary.error ? (
        <InlineState error={summary.error} what="This month’s summary" onRetry={() => summary.mutate()} />
      ) : (
        <Hero month={month} summary={summary.data ?? null} compare={compare} isCurrent={isCurrent} series={monthTotals.data} />
      )}

      {!noticesReady ? (
        <div className="notices-pending" role="status" aria-label="Loading">
          <Skeleton height={37} width="min(420px, 100%)" />
        </div>
      ) : (
        <>
          <Notices month={month} months={months} />
          <CalendarNextDays />

          <div className="grid grid-main stagger">
            <Card title="Income and spending" subtitle="Last 12 months. Select a month to see it.">
              {monthTotals.error ? (
                <InlineState error={monthTotals.error} what="The trend" onRetry={() => monthTotals.mutate()} compact />
              ) : monthTotals.data ? (
                <TrendChart months={monthTotals.data} selected={month} onSelect={setMonth} height={TREND_HEIGHT} />
              ) : (
                <TrendPlaceholder />
              )}
            </Card>

            <Card
              title="Top categories"
              subtitle={summary.data ? <>Share of <Money cents={spent} /> spent</> : " "}
              action={
                <Link href={month ? `/spending?month=${month}` : "/spending"} className="btn btn-plain">
                  See all
                </Link>
              }
            >
              {summary.error ? (
                <InlineState error={summary.error} what="Categories" compact />
              ) : !summary.data ? (
                <SkeletonRows rows={6} height={46} />
              ) : cats.length === 0 ? (
                <EmptyState title="No spending this month" />
              ) : (
                <BarList
                  label="Top spending categories"
                  items={cats.slice(0, 6).map((c) => ({
                    key: c.category,
                    label: c.category,
                    category: c.category,
                    cents: c.spent,
                    share: spent ? c.spent / spent : undefined,
                    href: `/spending?month=${month}&category=${encodeURIComponent(c.category)}`,
                  }))}
                />
              )}
            </Card>
          </div>

          <div className="grid grid-2 stagger">
            <WorthALook month={month} />
            <ComingUp />
          </div>

          <div className="grid grid-2 stagger">
            <DataFreshness />
            <CardLimits />
          </div>
        </>
      )}
    </Page>
  );
}
