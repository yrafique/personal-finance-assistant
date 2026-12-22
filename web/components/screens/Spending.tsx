"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import useSWR from "swr";
import { BarList } from "@/components/BarList";
import { IconChevronRight } from "@/components/Icons";
import { MonthPicker } from "@/components/MonthPicker";
import { Page } from "@/components/Page";
import { SpendColumns } from "@/components/TrendChart";
import { TxnTable } from "@/components/TxnTable";
import { Card, EmptyState, InlineState, Money, PageHeader, Skeleton, SkeletonRows } from "@/components/ui";
import { CategoryIcon } from "@/components/viz/CategoryIcon";
import { CountUpMoney } from "@/components/viz/CountUp";
import { Donut } from "@/components/viz/Donut";
import { Monogram } from "@/components/viz/Monogram";
import { getJSON } from "@/lib/api";
import { categoryMeta, totalsByFamily, type FamilyId } from "@/lib/categories";
import {
  FLOW_EXPLAINERS,
  countsAsSpending,
  flowLabel,
  spentByCategory,
  spentTotal,
} from "@/lib/flows";
import { MINUS, formatMoney, formatMonth, formatMonthName, formatMonthShort, formatPercent, monthEnd, shiftMonth } from "@/lib/format";
import { sameDaysLastMonth, summaryKey, usePeriodSpend, useSelectedMonth, useSummary, useTransactions, useUrlState } from "@/lib/hooks";
import { spring, springFast } from "@/lib/motion";
import type { Flow, Summary, Transaction } from "@/lib/types";

import "./spending.css";

const MERCHANT_FETCH_LIMIT = 1000;

type Vars = CSSProperties & Record<`--${string}`, string | number>;

const shareText = (f: number) => (f > 0 && f < 0.005 ? "<1%" : formatPercent(f));

/** Money that moved but isn't spending: one glyph tile per kind, by meaning. */
const FLOW_GLYPH: Record<string, { category: string; color: string }> = {
  card_payment: { category: "card payment", color: "var(--c-transfer)" },
  own_transfer: { category: "transfer", color: "var(--c-transfer)" },
  investment_transfer: { category: "investment", color: "var(--c-invest)" },
  retirement_withdrawal: { category: "retirement withdrawal", color: "var(--c-income)" },
  loan_proceeds: { category: "loan proceeds", color: "var(--c-debt)" },
};

function FlowGlyph({ flow }: { flow: string }) {
  const g = FLOW_GLYPH[flow] ?? { category: "other", color: "var(--c-neutral)" };
  const Glyph = categoryMeta(g.category).icon;
  const style: Vars = { "--cat-size": "32px", "--cat-color": g.color, "--cat-on": "#fff" };
  return (
    <span className="cat-icon" style={style} aria-hidden="true">
      <Glyph size={18} strokeWidth={2} aria-hidden="true" focusable="false" />
    </span>
  );
}

function Crumbs({
  month,
  category,
  merchant,
  go,
}: {
  month: string;
  category: string | null;
  merchant: string | null;
  go: (category: string | null, merchant: string | null) => void;
}) {
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      {category ? (
        <button type="button" onClick={() => go(null, null)}>
          All spending
        </button>
      ) : (
        <span aria-current="page">All spending in {formatMonthName(month)}</span>
      )}
      {category ? (
        <>
          <IconChevronRight size={14} />
          {merchant ? (
            <button type="button" onClick={() => go(category, null)}>
              {category}
            </button>
          ) : (
            <span aria-current="page">{category}</span>
          )}
        </>
      ) : null}
      {category && merchant ? (
        <>
          <IconChevronRight size={14} />
          <span aria-current="page">{merchant}</span>
        </>
      ) : null}
    </nav>
  );
}

function deltaText(now: number, before: number | undefined, label: string) {
  if (before === undefined) return null;
  const d = now - before;
  if (Math.abs(d) < 100) return `about the same as ${label}`;
  return `${d > 0 ? "+" : MINUS}${formatMoney(Math.abs(d), { wholeDollars: true })} vs ${label}`;
}

/** What each category is compared with: last month, or its first days while this month is in progress. */
interface CategoryBaseline {
  label: string;
  byCategory: Map<string, number>;
}

// ---------------------------------------------------------------- level 1: categories

function CategoriesLevel({ month, summary, baseline, open }: { month: string; summary: Summary; baseline?: CategoryBaseline; open: (c: string) => void }) {
  const cats = spentByCategory(summary);
  const total = spentTotal(summary);
  const notSpending = summary.by_flow.filter((f) => !countsAsSpending(f.flow) && f.flow !== "income" && f.count > 0);
  const refunds = summary.by_flow.find((f) => f.flow === "refund");
  const families = useMemo(() => totalsByFamily(cats, (c) => c.spent), [cats]);
  // Hover/focus highlights a family; selecting one narrows the category list to it.
  const [hot, setHot] = useState<FamilyId | null>(null);
  const [picked, setPicked] = useState<FamilyId | null>(null);
  const fam = families.find((f) => f.family.id === picked) ?? null;
  const focus = families.find((f) => f.family.id === hot) ?? fam;
  const shown = fam ? cats.filter((c) => categoryMeta(c.category).family.id === fam.family.id) : cats;
  const pick = (id: string) => setPicked((cur) => (cur === id ? null : (id as FamilyId)));

  return (
    <>
      <Card className="spend-summary">
        <div className="split-head">
          <p className="stat-label">Spent in {formatMonth(month)}</p>
          <p className="secondary t-footnote">
            {cats.length} categories
            {refunds && refunds.count ? (
              <>
                {" "}· after <Money cents={Math.abs(refunds.cents)} /> in refunds
              </>
            ) : null}
          </p>
        </div>
        {cats.length === 0 ? (
          <>
            <p className="big-number">
              <Money cents={total} />
            </p>
            <EmptyState title="No spending this month" art="chart" />
          </>
        ) : (
          <div className="spend-donut-grid">
            <Donut
              slices={families.map((f) => ({ id: f.family.id, value: Math.max(0, f.cents), color: f.family.color }))}
              active={focus?.family.id ?? null}
              onHover={(id) => setHot(id as FamilyId | null)}
              onSelect={pick}
            >
              {focus ? (
                <>
                  <span className="donut-kicker">{focus.family.label}</span>
                  <span className="donut-amount money">{formatMoney(focus.cents)}</span>
                  <span className="donut-sub">{total ? `${shareText(Math.max(0, focus.cents) / total)} of spending` : null}</span>
                </>
              ) : (
                <>
                  <span className="donut-kicker">Spent</span>
                  <CountUpMoney cents={total} className="donut-amount" />
                  <span className="donut-sub">{formatMonthName(month)}</span>
                </>
              )}
            </Donut>
            <ul className="fam-legend" aria-label="Spending by family">
              {families.map((f) => {
                const style: Vars = { "--cat-color": f.family.color };
                return (
                  <li key={f.family.id}>
                    <button
                      type="button"
                      className={`fam-row ${focus && focus.family.id !== f.family.id ? "is-dim" : ""}`}
                      aria-pressed={picked === f.family.id}
                      onClick={() => pick(f.family.id)}
                      onPointerEnter={() => setHot(f.family.id)}
                      onPointerLeave={() => setHot(null)}
                      onFocus={() => setHot(f.family.id)}
                      onBlur={() => setHot(null)}
                      style={style}
                    >
                      <span className="fam-swatch" aria-hidden="true" />
                      <span className="fam-name">
                        {f.family.label}
                        <span className="fam-count"> · {f.categories.length}</span>
                      </span>
                      <span className="fam-share">{total ? shareText(Math.max(0, f.cents) / total) : ""}</span>
                      <Money cents={f.cents} className="fam-amount" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Card>

      {cats.length ? (
        <Card
          title={fam ? fam.family.label : "Categories"}
          subtitle={fam ? `${shown.length} of ${cats.length} categories` : "Select one to see its merchants"}
          action={
            fam ? (
              <button type="button" className="btn btn-plain is-small" onClick={() => setPicked(null)}>
                Show all
              </button>
            ) : null
          }
        >
          <BarList
            label="Spending by category"
            items={shown.map((c) => ({
              key: c.category,
              label: c.category,
              category: c.category,
              cents: c.spent,
              share: total ? Math.max(0, c.spent) / total : undefined,
              meta: (
                <>
                  {c.count} {c.count === 1 ? "transaction" : "transactions"}
                  {baseline ? <> · {deltaText(c.spent, baseline.byCategory.get(c.category) ?? 0, baseline.label)}</> : null}
                </>
              ),
              onSelect: () => open(c.category),
            }))}
          />
        </Card>
      ) : null}

      {notSpending.length ? (
        <Card title="Not counted as spending" subtitle="Money that moved, but wasn’t spent. Leaving it out keeps purchases from being counted twice.">
          <ul className="flow-list has-glyphs">
            {notSpending.map((f) => (
              <li key={f.flow}>
                <FlowGlyph flow={f.flow} />
                <span style={{ fontWeight: 500 }}>
                  {flowLabel(f.flow)} <span className="secondary t-footnote">· {f.count}</span>
                </span>
                <Money cents={f.cents} sign="always" tone="inflow" />
                {FLOW_EXPLAINERS[f.flow as Flow] ? <span className="flow-explainer">{FLOW_EXPLAINERS[f.flow as Flow]}</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- level 2: merchants

function useCategoryHistory(category: string, month: string) {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
  return useSWR(["category-history", category, month], async () => {
    const results = await Promise.allSettled(months.map((m) => getJSON<Summary>(summaryKey(m)!)));
    return months.map((m, i) => {
      const r = results[i];
      if (r.status !== "fulfilled") return { month: m, cents: 0 };
      const found = spentByCategory(r.value).find((c) => c.category === category);
      return { month: m, cents: Math.max(0, found?.spent ?? 0) };
    });
  });
}

interface MerchantRow {
  name: string;
  spent: number;
  count: number;
}

function merchantsOf(items: Transaction[]): MerchantRow[] {
  const map = new Map<string, MerchantRow>();
  for (const t of items) {
    if (!countsAsSpending(t.flow)) continue;
    const name = t.merchant || t.description_raw;
    const row = map.get(name) ?? { name, spent: 0, count: 0 };
    row.spent -= t.amount_cents;
    row.count += 1;
    map.set(name, row);
  }
  return [...map.values()].sort((a, b) => b.spent - a.spent);
}

/** Merchants as magnitude bars, each with its monogram in the category's colour. Mirrors BarList's markup. */
function MerchantList({ label, category, rows, whole, open }: { label: string; category: string; rows: MerchantRow[]; whole: number; open: (m: string) => void }) {
  const reduce = useReducedMotion();
  const max = Math.max(1, ...rows.map((r) => Math.max(0, r.spent)));
  const color = categoryMeta(category).color;
  return (
    <ul className="bar-list merchant-list" aria-label={label}>
      {rows.map((m, i) => (
        <li key={m.name}>
          <button type="button" className="bar-row is-link merchant-row" onClick={() => open(m.name)}>
            <span className="bar-name">
              <Monogram name={m.name} category={category} size={28} />
              <span className="merchant-name">{m.name}</span>
              <span className="bar-meta">
                {m.count} {m.count === 1 ? "visit" : "visits"}
              </span>
            </span>
            <span className="bar-value">
              {whole ? <span className="bar-meta">{shareText(Math.max(0, m.spent) / whole)}</span> : null}
              <span className="money">{formatMoney(m.spent)}</span>
              <IconChevronRight size={14} className="secondary" />
            </span>
            <span className="bar-track has-mono" aria-hidden="true">
              <motion.span
                className="bar-fill"
                style={{ background: color }}
                initial={reduce ? false : { x: "-100%" }}
                animate={{ x: `${(-100 + (Math.max(0, m.spent) / max) * 100).toFixed(2)}%` }}
                transition={{ ...spring, delay: reduce ? 0 : Math.min(i, 8) * 0.03 }}
              />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function MerchantsLevel({ month, category, summary, open }: { month: string; category: string; summary: Summary; open: (m: string) => void }) {
  const txns = useTransactions({ month, category, limit: MERCHANT_FETCH_LIMIT });
  const history = useCategoryHistory(category, month);
  const cat = spentByCategory(summary).find((c) => c.category === category);
  const total = spentTotal(summary);
  const merchants = useMemo(() => merchantsOf(txns.data?.items ?? []), [txns.data]);

  return (
    <>
      <Card>
        <div className="split-head" style={{ marginBottom: 12 }}>
          <div className="drill-head">
            <CategoryIcon name={category} size={44} />
            <div>
              <p className="stat-label">
                {category} in {formatMonth(month)}
              </p>
              <p className="big-number">
                <CountUpMoney cents={cat?.spent ?? 0} />
              </p>
            </div>
          </div>
          {cat && total ? (
            <p className="secondary t-footnote">
              {Math.round((Math.max(0, cat.spent) / total) * 100)}% of spending · {cat.count}{" "}
              {cat.count === 1 ? "transaction" : "transactions"}
            </p>
          ) : null}
        </div>
        {history.data ? (
          <SpendColumns points={history.data} highlight={month} label={`${category} spending, last six months`} />
        ) : history.error ? null : (
          <Skeleton height={160} />
        )}
      </Card>

      <Card title="Merchants" subtitle="Where this category’s money went">
        {txns.error ? (
          <InlineState error={txns.error} what="Merchants" onRetry={() => txns.mutate()} compact />
        ) : !txns.data ? (
          <SkeletonRows rows={5} height={34} />
        ) : merchants.length === 0 ? (
          <EmptyState title="No purchases here this month" />
        ) : (
          <>
            <MerchantList label={`Merchants in ${category}`} category={category} rows={merchants} whole={cat?.spent ?? 0} open={open} />
            {txns.data.total > txns.data.items.length ? (
              <p className="secondary t-footnote" style={{ marginTop: 10 }}>
                Showing the first {txns.data.items.length} of {txns.data.total} transactions.
              </p>
            ) : null}
          </>
        )}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- level 3: transactions

function MerchantLevel({ month, category, merchant }: { month: string; category: string; merchant: string }) {
  const txns = useTransactions({ month, category, limit: MERCHANT_FETCH_LIMIT });
  const rows = useMemo(
    () => (txns.data?.items ?? []).filter((t) => (t.merchant || t.description_raw) === merchant && countsAsSpending(t.flow)),
    [txns.data, merchant],
  );
  const spent = rows.reduce((s, t) => s - t.amount_cents, 0);
  return (
    <Card className="is-flush">
      <div className="card-header" style={{ paddingBottom: 6 }}>
        <div className="drill-head">
          <Monogram name={merchant} category={category} size={44} />
          <div>
            <p className="stat-label">
              {merchant} · {formatMonth(month)}
            </p>
            <p className="big-number">
              <Money cents={spent} />
            </p>
          </div>
        </div>
        <Link
          className="btn btn-plain"
          href={`/transactions?q=${encodeURIComponent(merchant)}`}
        >
          All {merchant} history
        </Link>
      </div>
      {txns.error ? (
        <div style={{ padding: 20 }}>
          <InlineState error={txns.error} what="Transactions" onRetry={() => txns.mutate()} compact />
        </div>
      ) : !txns.data ? (
        <div style={{ padding: 20 }}>
          <SkeletonRows rows={4} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing left here" body="These transactions may have moved to another category." />
      ) : (
        <TxnTable items={rows} caption={`${merchant} transactions in ${formatMonth(month)}`} />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- screen

export function SpendingScreen() {
  const { month, months, setMonth, monthsError, monthsLoading, retryMonths } = useSelectedMonth();
  const noMonths = !monthsError && !monthsLoading && !month;
  const { get, set } = useUrlState();
  const category = get("category");
  const merchant = category ? get("merchant") : null;
  const summary = useSummary(month);
  // A month in progress is compared with the same days of the month before, not all of it.
  const same = useMemo(() => sameDaysLastMonth(month), [month]);
  const prev = useSummary(month && !same ? shiftMonth(month, -1) : null);
  const partialPrev = usePeriodSpend(same?.prevMonth ?? null, same?.through ?? null);
  const baseline = useMemo<CategoryBaseline | undefined>(() => {
    if (same) {
      if (!partialPrev.data) return undefined;
      const full = same.through === monthEnd(same.prevMonth);
      return {
        label: full ? formatMonthName(same.prevMonth) : `${formatMonthShort(same.prevMonth)} 1–${Number(same.through.slice(8))}`,
        byCategory: new Map(Object.entries(partialPrev.data.byCategory)),
      };
    }
    if (!prev.data || !prev.data.by_category.length) return undefined;
    return { label: "last month", byCategory: new Map(spentByCategory(prev.data).map((c) => [c.category, c.spent])) };
  }, [same, partialPrev.data, prev.data]);

  const depth = merchant ? 2 : category ? 1 : 0;
  const [prevDepth, setPrevDepth] = useState(depth);
  const [direction, setDirection] = useState(1);
  if (depth !== prevDepth) {
    setPrevDepth(depth);
    setDirection(depth > prevDepth ? 1 : -1);
  }

  const go = (c: string | null, m: string | null) => set({ category: c, merchant: m }, "push");

  const header = (
    <PageHeader
      title="Spending"
      subtitle="Category, then merchant, then each purchase"
      actions={<MonthPicker month={month} months={months} onChange={setMonth} placeholder={monthsError || noMonths ? "No months" : "Loading…"} />}
    />
  );

  let body;
  if (monthsError) body = <InlineState error={monthsError} what="Your months" onRetry={retryMonths} />;
  else if (noMonths)
    body = (
      <Card>
        <EmptyState title="No spending yet" body="Import a statement, and your spending will show here by category." />
      </Card>
    );
  else if (summary.error) body = <InlineState error={summary.error} what="Spending" onRetry={() => summary.mutate()} />;
  else if (!month || !summary.data)
    body = (
      <div className="card">
        <SkeletonRows rows={7} height={36} />
      </div>
    );
  else if (merchant && category) body = <MerchantLevel month={month} category={category} merchant={merchant} />;
  else if (category) body = <MerchantsLevel month={month} category={category} summary={summary.data} open={(m) => go(category, m)} />;
  else
    body = (
      <CategoriesLevel
        month={month}
        summary={summary.data}
        baseline={baseline}
        open={(c) => go(c, null)}
      />
    );


  return (
    <Page>
      {header}
      {month ? (
        <Crumbs month={month} category={category} merchant={merchant} go={go} />
      ) : monthsLoading ? (
        // Holds the breadcrumb's line while the months load, so the content below doesn't jump.
        <div className="crumbs" aria-hidden="true">
          <span aria-current="page">&nbsp;</span>
        </div>
      ) : null}
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
          key={`${depth}-${category ?? ""}-${merchant ?? ""}`}
          custom={direction}
          variants={{
            // Deeper levels come in from the right and leave to the left; going back
            // reverses it. Reduced motion keeps only the cross-fade.
            enter: (dir: number) => ({ opacity: 0, x: dir * 32 }),
            center: { opacity: 1, x: 0 },
            exit: (dir: number) => ({ opacity: 0, x: dir * -32 }),
          }}
          initial="enter"
          animate="center"
          exit="exit"
          transition={springFast}
          className="spend-level stagger"
          style={{ display: "flex", flexDirection: "column", gap: 20 }}
        >
          {body}
        </motion.div>
      </AnimatePresence>
    </Page>
  );
}
