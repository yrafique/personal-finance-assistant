"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { monthIncome, monthSpent } from "@/lib/flows";
import { formatMoney, formatMonth, formatMonthShort } from "@/lib/format";
import type { MonthTotal } from "@/lib/types";
import "./TrendChart.css";

interface Point {
  month: string;
  label: string;
  income: number;
  spent: number;
}

interface TooltipPayload {
  payload?: Point;
}

function TrendTooltip({ active, payload }: { active?: boolean; payload?: TooltipPayload[] }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const net = p.income - p.spent;
  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip-title">{formatMonth(p.month)}</p>
      <div className="chart-tooltip-row">
        <span>
          <i className="legend-swatch" style={{ background: "var(--chart-income)" }} />
          Income
        </span>
        <span className="money">{formatMoney(p.income * 100)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span>
          <i className="legend-swatch" style={{ background: "var(--chart-spend)" }} />
          Spent
        </span>
        <span className="money">{formatMoney(p.spent * 100)}</span>
      </div>
      <div className="chart-tooltip-row" style={{ marginTop: 4, fontWeight: 600 }}>
        <span>Net</span>
        <span className="money">{formatMoney(Math.round(net * 100), { sign: "always" })}</span>
      </div>
    </div>
  );
}

/**
 * Income and spending per month, as paired columns on one axis. The selected
 * month is full strength; the others recede. Clicking a month selects it.
 */
export function TrendChart({
  months,
  selected,
  onSelect,
  height = 260,
}: {
  months: MonthTotal[];
  selected: string | null;
  onSelect?: (month: string) => void;
  height?: number;
}) {
  const data: Point[] = useMemo(
    () =>
      [...months]
        .sort((a, b) => (a.month < b.month ? -1 : 1))
        .slice(-12)
        .map((m) => ({
          month: m.month,
          label: formatMonthShort(m.month),
          income: monthIncome(m) / 100,
          spent: monthSpent(m) / 100,
        })),
    [months],
  );

  const dim = (m: string) => (selected && m !== selected ? 0.38 : 1);
  // One tick style per axis: compact (10K) only when the axis reaches 10,000.
  const compact = Math.max(0, ...data.map((d) => Math.max(d.income, d.spent))) >= 10000;

  return (
    <figure className="trend-chart" style={{ margin: 0 }}>
      <div className="legend" style={{ marginBottom: 10 }}>
        <span className="legend-item">
          <i className="legend-swatch" style={{ background: "var(--chart-income)" }} /> Income
        </span>
        <span className="legend-item">
          <i className="legend-swatch" style={{ background: "var(--chart-spend)" }} /> Spent
        </span>
      </div>
      <div className="chart-wrap" style={{ height }} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>
          <BarChart
            data={data}
            barGap={2}
            barCategoryGap="22%"
            accessibilityLayer={false}
            margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
            onClick={(state) => {
              const idx = state?.activeTooltipIndex;
              const i = typeof idx === "number" ? idx : Number(idx);
              if (onSelect && Number.isFinite(i) && data[i]) onSelect(data[i].month);
            }}
            style={{ cursor: onSelect ? "pointer" : undefined }}
          >
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={{ stroke: "var(--chart-axis)" }}
              tick={{ fill: "var(--chart-tick)", fontSize: 12 }}
              interval="preserveStartEnd"
              minTickGap={4}
            />
            <YAxis
              width={52}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-tick)", fontSize: 12 }}
              tickFormatter={(v: number) => formatMoney(v * 100, { compact, wholeDollars: true })}
            />
            <Tooltip content={<TrendTooltip />} cursor={{ fill: "var(--fill-2)", stroke: "none", radius: 6 }} isAnimationActive={false} />
            <Bar dataKey="income" name="Income" fill="var(--chart-income)" radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.month} fillOpacity={dim(d.month)} />
              ))}
            </Bar>
            <Bar dataKey="spent" name="Spent" fill="var(--chart-spend)" radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.month} fillOpacity={dim(d.month)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Income and spending by month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Income</th>
            <th scope="col">Spent</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}>
              <th scope="row">{formatMonth(d.month)}</th>
              <td>{formatMoney(Math.round(d.income * 100))}</td>
              <td>{formatMoney(Math.round(d.spent * 100))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** A single-series column chart (e.g. one category over recent months). */
export function SpendColumns({
  points,
  highlight,
  height = 160,
  label,
}: {
  points: Array<{ month: string; cents: number }>;
  highlight?: string | null;
  height?: number;
  label: string;
}) {
  const data = points.map((p) => ({ month: p.month, label: formatMonthShort(p.month), spent: p.cents / 100 }));
  const compact = Math.max(0, ...data.map((d) => d.spent)) >= 10000;
  return (
    <figure className="trend-chart" style={{ margin: 0 }}>
      <div className="chart-wrap" style={{ height }} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height }}>
          <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap="28%" accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--chart-axis)" }} tick={{ fill: "var(--chart-tick)", fontSize: 12 }} />
            <YAxis
              width={48}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--chart-tick)", fontSize: 12 }}
              tickFormatter={(v: number) => formatMoney(v * 100, { compact, wholeDollars: true })}
            />
            <Tooltip
              cursor={{ fill: "var(--fill-2)" }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const p = (payload?.[0] as { payload?: { month: string; spent: number } } | undefined)?.payload;
                if (!active || !p) return null;
                return (
                  <div className="chart-tooltip">
                    <p className="chart-tooltip-title">{formatMonth(p.month)}</p>
                    <div className="chart-tooltip-row">
                      <span>Spent</span>
                      <span className="money">{formatMoney(Math.round(p.spent * 100))}</span>
                    </div>
                  </div>
                );
              }}
            />
            <Bar dataKey="spent" fill="var(--chart-spend)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.month} fillOpacity={highlight && d.month !== highlight ? 0.38 : 1} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}>
              <th scope="row">{formatMonth(d.month)}</th>
              <td>{formatMoney(Math.round(d.spent * 100))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
