"use client";

import { useMemo } from "react";
import { IconClose } from "@/components/Icons";
import { Page } from "@/components/Page";
import { KIND_LABEL, NodeTile, Sankey, SankeyLegend, linkId, type SankeySelection } from "@/components/Sankey";
import { TxnTable } from "@/components/TxnTable";
import { Card, EmptyState, InlineState, Money, PageHeader, Skeleton, SkeletonRows } from "@/components/ui";
import { formatCount, formatMonth, formatMonthShort, isValidMonth, shiftMonth } from "@/lib/format";
import { lastCompleteMonth, useFlowRows, useFlows, useMonthList, useUrlState } from "@/lib/hooks";
import type { FlowGraph } from "@/lib/types";

const DRILL_ROWS = 100;

function parseSel(raw: string | null): SankeySelection {
  if (!raw) return null;
  const i = raw.indexOf(":");
  const type = raw.slice(0, i);
  const id = raw.slice(i + 1);
  return (type === "node" || type === "link") && id ? { type, id } : null;
}

function rangeLabel(from: string, to: string) {
  if (from === to) return formatMonth(from);
  return from.slice(0, 4) === to.slice(0, 4)
    ? `${formatMonthShort(from)} – ${formatMonth(to)}`
    : `${formatMonthShort(from)} ${from.slice(0, 4)} – ${formatMonth(to)}`;
}

function Drill({ graph, sel, onClose }: { graph: FlowGraph; sel: NonNullable<SankeySelection>; onClose: () => void }) {
  const link = sel.type === "link" ? graph.links.find((l) => linkId(l) === sel.id) : undefined;
  // A link reads as its destination (that is what it paid for).
  const node = graph.nodes.find((n) => n.id === (link ? link.target : sel.id));
  const rows = useFlowRows(graph.from, graph.to, link ? { source: link.source, target: link.target } : { node: sel.id });
  if (!node) return null;
  const title = link ? `${graph.nodes.find((n) => n.id === link.source)?.label} → ${node.label}` : node.label;
  const total = (end: "source" | "target") => graph.links.filter((l) => l[end] === node.id).reduce((s, l) => s + l.cents, 0);
  const cents = link ? link.cents : Math.max(total("source"), total("target"));

  return (
    <Card
      id="flow-detail"
      className="flow-detail"
      title={
        <span className="drill-title">
          <NodeTile node={node} size={26} />
          <span>{title}</span>
        </span>
      }
      subtitle={
        <>
          <Money cents={cents} /> · {rangeLabel(graph.from, graph.to)}
          {link ? "" : ` · ${KIND_LABEL[node.kind]}`}
        </>
      }
      action={
        <button type="button" className="icon-btn is-small" aria-label="Close details" onClick={onClose}>
          <IconClose size={18} />
        </button>
      }
    >
      {rows.error ? (
        <InlineState error={rows.error} what="These transactions" onRetry={() => rows.mutate()} compact />
      ) : !rows.data ? (
        <SkeletonRows rows={5} height={40} />
      ) : (
        <>
          <div className="drill-table">
            <TxnTable items={rows.data.slice(0, DRILL_ROWS)} caption={`Transactions in ${title}`} />
          </div>
          <p className="secondary t-footnote" style={{ marginTop: 10 }}>
            {rows.data.length > DRILL_ROWS ? `The ${DRILL_ROWS} most recent of ` : ""}
            {formatCount(rows.data.length)} {rows.data.length === 1 ? "transaction" : "transactions"}
          </p>
        </>
      )}
    </Card>
  );
}

function FlowTable({ graph, onPick }: { graph: FlowGraph; onPick: (s: SankeySelection) => void }) {
  const name = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const rows = [...graph.links].sort((a, b) => b.cents - a.cents);
  return (
    <details className="flow-table">
      <summary>All {rows.length} flows as a table</summary>
      <div className="table-scroll">
        <table className="txn-table">
          <caption className="sr-only">Every flow between nodes</caption>
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col">To</th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={linkId(l)}>
                <td>{name.get(l.source) ?? l.source}</td>
                <td>
                  <button type="button" className="link-btn" onClick={() => onPick({ type: "link", id: linkId(l) })}>
                    {name.get(l.target) ?? l.target}
                  </button>
                </td>
                <td className="num">
                  <Money cents={l.cents} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function FlowsScreen() {
  const { get, set } = useUrlState();
  const { months, error: monthsError, isLoading } = useMonthList();
  const last = lastCompleteMonth(months) ?? months[0] ?? null;
  const toParam = get("to");
  const fromParam = get("from");
  const to = isValidMonth(toParam) ? toParam : last;
  const from = isValidMonth(fromParam) ? fromParam : to ? shiftMonth(to, -11) : null;
  const sel = parseSel(get("sel"));
  const flows = useFlows(from, to);

  const ascending = useMemo(
    () => [...new Set([...months, ...(from ? [from] : []), ...(to ? [to] : [])])].sort(),
    [months, from, to],
  );
  const pick = (s: SankeySelection) => {
    set({ sel: s ? `${s.type}:${s.id}` : null });
    if (s) {
      requestAnimationFrame(() => {
        const el = document.getElementById("flow-detail");
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
      });
    }
  };
  const setRange = (f: string, t: string) => set({ from: f, to: t, sel: null });

  const header = (
    <PageHeader
      title="Money flow"
      subtitle={from && to ? `Where money came from and where it went, ${rangeLabel(from, to)}` : "Where money came from and where it went"}
      actions={
        <div className="range-picker" role="group" aria-label="Month range">
          <select className="select" aria-label="From month" value={from ?? ""} disabled={!months.length} onChange={(e) => to && setRange(e.target.value, e.target.value > to ? e.target.value : to)}>
            {ascending.map((m) => (
              <option key={m} value={m}>
                {formatMonth(m)}
              </option>
            ))}
          </select>
          <span className="secondary" aria-hidden="true">
            to
          </span>
          <select className="select" aria-label="To month" value={to ?? ""} disabled={!months.length} onChange={(e) => from && setRange(e.target.value < from ? e.target.value : from, e.target.value)}>
            {ascending.map((m) => (
              <option key={m} value={m}>
                {formatMonth(m)}
              </option>
            ))}
          </select>
        </div>
      }
    />
  );

  const presets: Array<[string, number]> = [
    ["12 months", 12],
    ["6 months", 6],
    ["3 months", 3],
  ];

  return (
    <Page>
      {header}
      {/* Always rendered (disabled until the months arrive) so nothing below it moves. */}
      {last || isLoading ? (
        <div className="segmented range-presets" role="group" aria-label="Quick ranges">
          {presets.map(([label, n]) => {
            const f = last ? shiftMonth(last, -(n - 1)) : null;
            return (
              <button key={label} type="button" disabled={!last} aria-pressed={!!last && from === f && to === last} onClick={() => last && f && setRange(f, last)}>
                {label}
              </button>
            );
          })}
        </div>
      ) : null}

      {monthsError ? (
        <InlineState error={monthsError} what="Your months" />
      ) : !isLoading && !months.length ? (
        <Card>
          <EmptyState title="No transactions yet" body="Import a statement and this page will show how money moves between your accounts." />
        </Card>
      ) : (
        <>
          <Card
            title="Flow of money"
            subtitle="Width is money. Select a node or a band to see the transactions behind it."
            className="sankey-card"
          >
            <div className="sankey-legend-row">
              <SankeyLegend />
              <span className="sankey-scroll-hint t-footnote secondary">Scroll sideways to see where it went</span>
            </div>
            {flows.error ? (
              <InlineState error={flows.error} what="Money flow" onRetry={() => flows.mutate()} />
            ) : !flows.data ? (
              <Skeleton height={440} />
            ) : flows.data.links.length === 0 ? (
              <EmptyState title="No money moved in this range" body="Pick a different range." />
            ) : (
              <>
                <div aria-busy={flows.isValidating} style={{ opacity: flows.isValidating && flows.isLoading ? 0.6 : 1 }}>
                  <Sankey graph={flows.data} selected={sel} onSelect={pick} />
                </div>
                <FlowTable graph={flows.data} onPick={pick} />
              </>
            )}
          </Card>

          {flows.data && sel ? (
            <Drill graph={flows.data} sel={sel} onClose={() => pick(null)} />
          ) : null}
        </>
      )}
    </Page>
  );
}
