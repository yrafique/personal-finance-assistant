"use client";

import { motion } from "motion/react";
import { useMemo, useState, type ComponentType } from "react";
import { IconCalendar, IconCalendarCheck, IconCalendarRange, IconRepeat } from "@/components/Icons";
import { Page } from "@/components/Page";
import { Card, EmptyState, InlineState, Money, PageHeader, SkeletonRows } from "@/components/ui";
import { CategoryDot } from "@/components/viz/CategoryIcon";
import { Monogram } from "@/components/viz/Monogram";
import { totalsByFamily } from "@/lib/categories";
import { daysBetween, formatDay, relativeDays, todayISO } from "@/lib/format";
import { useRecurring } from "@/lib/hooks";
import { springSlow } from "@/lib/motion";
import type { Recurring } from "@/lib/types";
import "@/components/txn.css";
import "./recurring.css";

const CADENCE: Record<string, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  semimonthly: "Twice a month",
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannual: "Twice a year",
  annual: "Yearly",
  yearly: "Yearly",
};
const CADENCE_ICON: Record<string, ComponentType<{ size?: number }>> = {
  weekly: IconRepeat,
  biweekly: IconRepeat,
  semimonthly: IconRepeat,
  monthly: IconCalendar,
  quarterly: IconCalendarRange,
  semiannual: IconCalendarRange,
  annual: IconCalendarCheck,
  yearly: IconCalendarCheck,
};
const cadenceLabel = (c: string) => CADENCE[c.toLowerCase()] ?? c.charAt(0).toUpperCase() + c.slice(1);

type Sort = "next" | "cost";

function Cadence({ cadence }: { cadence: string }) {
  const Glyph = CADENCE_ICON[cadence.toLowerCase()] ?? IconRepeat;
  return (
    <span className={`cadence-badge is-${cadence.toLowerCase().replace(/[^a-z]/g, "") || "other"}`}>
      <Glyph size={13} />
      {cadenceLabel(cadence)}
    </span>
  );
}

function NextDate({ r, today }: { r: Recurring; today: string }) {
  if (!r.next_date) return <span className="secondary">—</span>;
  const days = daysBetween(today, r.next_date);
  const cls = days < 0 ? "overdue" : days <= 7 ? "due-soon" : "";
  return (
    <span className={`next-chip ${cls ? `is-${cls}` : ""}`}>
      <IconCalendar size={14} />
      <span className="next-text">
        <span className="next-date">{formatDay(r.next_date)}</span>{" "}
        <span className={`t-footnote ${cls || "secondary"}`}>
          {days < 0 ? `expected ${relativeDays(r.next_date, today)}` : relativeDays(r.next_date, today)}
        </span>
      </span>
    </span>
  );
}

function RecurringTable({ rows, today, caption }: { rows: Recurring[]; today: string; caption: string }) {
  return (
    <div className="table-scroll">
      <table className="txn-table rec-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Merchant</th>
            <th scope="col">How often</th>
            <th scope="col">Next</th>
            <th scope="col" className="num">
              Each time
            </th>
            <th scope="col" className="num">
              Per month
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.merchant}|${r.cadence}|${r.avg_cents}|${i}`}>
              <td className="c-desc c-merchant">
                <div className="txn-line">
                  <Monogram name={r.merchant} category={r.category} size={34} className="txn-mono" />
                  <div className="txn-desc">
                    <div className="txn-merchant">{r.merchant}</div>
                    <div className="txn-raw">
                      Last {formatDay(r.last_date)} · {r.count} charges
                    </div>
                  </div>
                </div>
              </td>
              <td className="c-account">
                <Cadence cadence={r.cadence} />
              </td>
              <td className="c-date">
                <NextDate r={r} today={today} />
              </td>
              <td className="c-cat num">
                <Money cents={Math.abs(r.avg_cents)} />
              </td>
              <td className="c-amount num txn-amount">
                <Money cents={Math.abs(r.monthly_cents)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RecurringScreen() {
  const { data, error, mutate } = useRecurring();
  const [sort, setSort] = useState<Sort>("next");
  const today = todayISO();

  const { bills, income, monthly, dueSoon, byFamily } = useMemo(() => {
    // Charges the backend marks inactive (stopped) are left out of totals.
    const all = (data ?? []).filter((r) => r.active !== false);
    // Money out is negative; a backend that sends positive magnitudes is treated as all bills.
    const anyNegative = all.some((r) => r.avg_cents < 0);
    const isBill = (r: Recurring) => (anyNegative ? r.avg_cents < 0 : true);
    const bills = all.filter(isBill);
    const income = all.filter((r) => !isBill(r));
    const sorter =
      sort === "next"
        ? (a: Recurring, b: Recurring) => (a.next_date ?? "9999") < (b.next_date ?? "9999") ? -1 : 1
        : (a: Recurring, b: Recurring) => Math.abs(b.monthly_cents) - Math.abs(a.monthly_cents);
    bills.sort(sorter);
    const monthly = bills.reduce((s, r) => s + Math.abs(r.monthly_cents), 0);
    const dueSoon = bills.filter((r) => r.next_date && daysBetween(today, r.next_date) >= 0 && daysBetween(today, r.next_date) <= 7);
    // Monthly cost by category family (the same colours as everywhere else in the app).
    const byFamily = totalsByFamily(
      bills.map((r) => ({ category: r.category || "Uncategorized", cents: Math.abs(r.monthly_cents) })),
      (r) => r.cents ?? 0,
    ).filter((f) => f.cents > 0);
    return { bills, income, monthly, dueSoon, byFamily };
  }, [data, sort, today]);

  const dueSoonTotal = dueSoon.reduce((s, r) => s + Math.abs(r.avg_cents), 0);

  return (
    <Page>
      <PageHeader title="Recurring" subtitle="Subscriptions and bills that repeat" />

      {error ? (
        <InlineState error={error} what="Recurring charges" onRetry={() => mutate()} />
      ) : !data ? (
        <SkeletonRows rows={6} height={48} />
      ) : bills.length === 0 && income.length === 0 ? (
        <Card>
          <EmptyState title="No recurring charges found" body="Once a merchant bills you on a schedule, it will show up here." />
        </Card>
      ) : (
        <>
          <section className="card card-hero rec-summary" aria-label="Recurring totals">
            <div>
              <p className="stat-label">Every month</p>
              <p className="hero-value">
                <Money cents={monthly} />
              </p>
              <p className="stat-foot">Bills and subscriptions, averaged per month</p>
            </div>
            <div>
              <p className="stat-label">Per year</p>
              <p className="stat-value">
                <Money cents={monthly * 12} wholeDollars />
              </p>
              <p className="stat-foot">{bills.length} recurring charges</p>
            </div>
            <div>
              <p className="stat-label">Next 7 days</p>
              <p className="stat-value">
                <Money cents={dueSoonTotal} />
              </p>
              <p className="stat-foot">
                {dueSoon.length ? `${dueSoon.length} ${dueSoon.length === 1 ? "charge" : "charges"} expected` : "Nothing due"}
              </p>
            </div>
          </section>

          {byFamily.length > 1 && monthly > 0 ? (
            <Card title="Where it goes" subtitle="Monthly cost of bills and subscriptions, by kind of spending">
              <motion.div
                className="rec-bar"
                role="img"
                aria-label={`Monthly recurring cost by kind: ${byFamily.map((f) => f.family.label).join(", ")}`}
                initial={{ scaleX: 0, opacity: 0.4 }}
                animate={{ scaleX: 1, opacity: 1 }}
                transition={springSlow}
              >
                {byFamily.map((f) => (
                  <span key={f.family.id} className="rec-bar-seg" style={{ flexGrow: f.cents, background: f.family.color }} />
                ))}
              </motion.div>
              <ul className="rec-legend" aria-label="Monthly cost by kind">
                {byFamily.map((f) => (
                  <li key={f.family.id}>
                    <CategoryDot name={f.categories[0]} />
                    <span className="rec-legend-name">{f.family.label}</span>
                    <Money cents={f.cents} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card
            className="is-flush"
            title="Bills and subscriptions"
            action={
              <div className="segmented" role="group" aria-label="Sort by">
                <button type="button" aria-pressed={sort === "next"} onClick={() => setSort("next")}>
                  Next due
                </button>
                <button type="button" aria-pressed={sort === "cost"} onClick={() => setSort("cost")}>
                  Cost
                </button>
              </div>
            }
          >
            <RecurringTable rows={bills} today={today} caption="Bills and subscriptions" />
          </Card>

          {income.length ? (
            <Card className="is-flush" title="Recurring income">
              <RecurringTable rows={income} today={today} caption="Recurring income" />
            </Card>
          ) : null}
        </>
      )}
    </Page>
  );
}
