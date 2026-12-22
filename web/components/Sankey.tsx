"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { LucideIcon } from "lucide-react";
import { categoryMeta } from "@/lib/categories";
import { formatMoney, formatPercent } from "@/lib/format";
import type { FlowGraph, FlowLink, FlowNode, FlowNodeKind } from "@/lib/types";
import "./screens/flows.css";

// A hand-laid-out Sankey in plain SVG: columns by longest path from a source,
// sinks justified to the last column, ribbons stacked in the order of the node
// they land on so they never cross inside a node. Values are integer cents.

export type SankeySelection = { type: "node"; id: string } | { type: "link"; id: string } | null;

export const linkId = (l: Pick<FlowLink, "source" | "target">) => `${l.source}→${l.target}`;

interface LaidNode extends FlowNode {
  paint: NodePaint;
  x: number;
  y: number;
  h: number;
  depth: number;
  value: number;
  inValue: number;
  outValue: number;
}
interface LaidLink extends FlowLink {
  id: string;
  w: number;
  sy: number;
  ty: number;
  s: LaidNode;
  t: LaidNode;
}

const NODE_W = 12;
const MIN_GAP = 10;
const LABEL_ROOM = 18; // vertical room a one-line label needs
const KIND_ORDER: Record<FlowNodeKind, number> = { income: 0, account: 1, outflow: 2, category: 3 };

export const KIND_LABEL: Record<FlowNodeKind, string> = {
  income: "Money in",
  account: "Accounts",
  outflow: "Bills, savings and loans",
  category: "Spending",
};

function layout(graph: FlowGraph, width: number, labelRight: number) {
  const nodes = new Map<string, LaidNode>();
  for (const n of graph.nodes) nodes.set(n.id, { ...n, paint: paintOf(n), x: 0, y: 0, h: 0, depth: 0, value: 0, inValue: 0, outValue: 0 });
  const links = graph.links.filter((l) => nodes.has(l.source) && nodes.has(l.target) && l.source !== l.target && l.cents > 0);
  for (const l of links) {
    nodes.get(l.source)!.outValue += l.cents;
    nodes.get(l.target)!.inValue += l.cents;
  }
  const live = [...nodes.values()].filter((n) => n.inValue || n.outValue);
  for (const n of live) n.value = Math.max(n.inValue, n.outValue);

  // Depth: longest path from any source (bounded, so a cycle can't loop forever).
  for (let i = 0; i < live.length; i++) {
    let changed = false;
    for (const l of links) {
      const s = nodes.get(l.source)!;
      const t = nodes.get(l.target)!;
      if (t.depth < s.depth + 1) {
        t.depth = s.depth + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const maxDepth = Math.max(1, ...live.map((n) => n.depth));
  for (const n of live) if (!n.outValue) n.depth = maxDepth; // sinks line up on the right

  const columns: LaidNode[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const n of live) columns[Math.min(n.depth, maxDepth)].push(n);
  for (const col of columns) {
    col.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.value - a.value);
  }

  // Vertical scale: the busiest column sets it, so equal money is equal height everywhere.
  // Many small nodes need room for their labels, so the diagram grows with the longest column.
  const target = Math.max(440, ...columns.map((c) => c.length * 26));
  const ky = Math.min(
    ...columns.filter((c) => c.length).map((c) => (target - MIN_GAP * (c.length - 1)) / c.reduce((s, n) => s + n.value, 0)),
  );
  let height = 0;
  for (const col of columns) {
    let y = 0;
    col.forEach((n, i) => {
      n.h = Math.max(2, n.value * ky);
      if (i > 0) {
        const prev = col[i - 1];
        // Leave room for both labels when the nodes are thin.
        const need = Math.max(MIN_GAP, LABEL_ROOM - (prev.h + n.h) / 2);
        y += need;
      }
      n.y = y;
      y += n.h;
    });
    height = Math.max(height, y);
  }
  // Centre shorter columns.
  for (const col of columns) {
    if (!col.length) continue;
    const bottom = col[col.length - 1].y + col[col.length - 1].h;
    const shift = (height - bottom) / 2;
    for (const n of col) n.y += shift;
  }

  const span = Math.max(1, width - NODE_W - labelRight);
  for (const n of live) n.x = (n.depth / maxDepth) * span;

  // Ribbons: stacked at each end in the order of the node on the other end.
  const laid: LaidLink[] = links.map((l) => ({ ...l, id: linkId(l), w: Math.max(1, l.cents * ky), sy: 0, ty: 0, s: nodes.get(l.source)!, t: nodes.get(l.target)! }));
  for (const n of live) {
    const outs = laid.filter((l) => l.s === n).sort((a, b) => a.t.y - b.t.y);
    const ins = laid.filter((l) => l.t === n).sort((a, b) => a.s.y - b.s.y);
    const scaleOut = n.outValue ? n.h / (n.outValue * ky) : 1;
    const scaleIn = n.inValue ? n.h / (n.inValue * ky) : 1;
    let y = n.y;
    for (const l of outs) {
      l.sy = y;
      y += l.cents * ky * Math.min(1, scaleOut);
    }
    y = n.y;
    for (const l of ins) {
      l.ty = y;
      y += l.cents * ky * Math.min(1, scaleIn);
    }
  }
  return { nodes: live, links: laid, height: Math.ceil(height), maxDepth };
}

function ribbon(l: LaidLink) {
  const x0 = l.s.x + NODE_W;
  const x1 = l.t.x;
  const xm = (x0 + x1) / 2;
  const w = l.w;
  const y0 = l.sy;
  const y1 = l.ty;
  return `M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}L${x1},${y1 + w}C${xm},${y1 + w} ${xm},${y0 + w} ${x0},${y0 + w}Z`;
}

const kindClass = (k: FlowNodeKind) => `k-${k}`;

// ---------------------------------------------------------------- colour by meaning

/** What a node means, for its colour: the validated semantic and category tokens (theme.css). */
export type SankeyRole = "income" | "account" | "transfer" | "invest" | "debt" | "spending" | "neutral";

export interface NodePaint {
  role: SankeyRole;
  color: string;
  /** Glyph for a labelled tile, when the node stands for a known kind of spending or saving. */
  icon?: LucideIcon;
  onColor?: string;
}

const ROLE_COLOR: Record<SankeyRole, string> = {
  income: "var(--c-income)",
  account: "var(--c-neutral)",
  transfer: "var(--c-transfer)",
  invest: "var(--c-invest)",
  debt: "var(--c-debt)",
  spending: "var(--cat-food)",
  neutral: "var(--c-neutral)",
};

export function paintOf(n: Pick<FlowNode, "id" | "label" | "kind">): NodePaint {
  const text = n.label.toLowerCase();
  switch (n.kind) {
    case "account":
      return { role: "account", color: ROLE_COLOR.account };
    case "income":
      return /^transfers|other accounts/.test(text) ? { role: "transfer", color: ROLE_COLOR.transfer } : { role: "income", color: ROLE_COLOR.income };
    case "category": {
      const m = categoryMeta(n.label);
      return { role: "spending", color: m.color, icon: m.icon, onColor: m.onColor };
    }
    case "outflow": {
      const as = (role: SankeyRole, like: string): NodePaint => ({ role, color: ROLE_COLOR[role], icon: categoryMeta(like).icon, onColor: "#fff" });
      if (/invest/.test(text)) return as("invest", "investment");
      if (/loan/.test(text)) return as("debt", "loan payment");
      return as("transfer", "transfer");
    }
  }
}

interface Hover {
  sel: NonNullable<SankeySelection>;
  x: number;
  y: number;
}

export function Sankey({
  graph,
  selected,
  onSelect,
}: {
  graph: FlowGraph;
  selected: SankeySelection;
  onSelect: (s: SankeySelection) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [hover, setHover] = useState<Hover | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Below 680px the diagram keeps its width and scrolls inside its own frame.
  const drawW = Math.max(680, width);
  const labelRight = drawW < 900 ? 160 : 220;
  const { nodes, links, height } = useMemo(() => layout(graph, drawW, labelRight), [graph, drawW, labelRight]);
  const total = useMemo(() => nodes.filter((n) => n.depth === 0).reduce((s, n) => s + n.value, 0), [nodes]);

  const active = hover?.sel ?? selected;
  const touches = (l: LaidLink) =>
    !active ? true : active.type === "link" ? l.id === active.id : l.source === active.id || l.target === active.id;
  const nodeOn = (n: LaidNode) =>
    !active ? true : active.type === "node" ? n.id === active.id || links.some((l) => touches(l) && (l.s === n || l.t === n)) : links.some((l) => l.id === active.id && (l.s === n || l.t === n));

  const point = (e: PointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left + wrapRef.current!.scrollLeft, y: e.clientY - r.top };
  };
  const toggle = (sel: NonNullable<SankeySelection>) =>
    onSelect(selected && selected.type === sel.type && selected.id === sel.id ? null : sel);
  const onKey = (sel: NonNullable<SankeySelection>) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle(sel);
    }
  };

  const tip = (() => {
    if (!hover) return null;
    if (hover.sel.type === "node") {
      const n = nodes.find((x) => x.id === hover.sel.id);
      if (!n) return null;
      return (
        <>
          <p className="chart-tooltip-title">{n.label}</p>
          {n.inValue ? (
            <div className="chart-tooltip-row">
              <span>In</span>
              <span className="money">{formatMoney(n.inValue)}</span>
            </div>
          ) : null}
          {n.outValue ? (
            <div className="chart-tooltip-row">
              <span>Out</span>
              <span className="money">{formatMoney(n.outValue)}</span>
            </div>
          ) : null}
          <p className="chart-tooltip-hint">Click to see the transactions</p>
        </>
      );
    }
    const l = links.find((x) => x.id === hover.sel.id);
    if (!l) return null;
    return (
      <>
        <p className="chart-tooltip-title">
          {l.s.label} → {l.t.label}
        </p>
        <div className="chart-tooltip-row">
          <span>Amount</span>
          <span className="money">{formatMoney(l.cents)}</span>
        </div>
        <div className="chart-tooltip-row">
          <span>Share of {l.s.label}</span>
          <span className="money">{formatPercent(l.cents / Math.max(1, l.s.outValue))}</span>
        </div>
        {l.count ? (
          <div className="chart-tooltip-row">
            <span>Transactions</span>
            <span className="money">{l.count}</span>
          </div>
        ) : null}
      </>
    );
  })();

  // One gradient per (source colour, target colour) pair. Ribbons span exactly
  // x0..x1, so a bounding-box gradient runs from the source node to the target.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const grads = useMemo(() => {
    const ids = new Map<string, { id: string; from: string; to: string }>();
    const byLink = new Map<string, string>();
    for (const l of links) {
      const key = `${l.s.paint.color}|${l.t.paint.color}`;
      let g = ids.get(key);
      if (!g) {
        g = { id: `sk-${uid}-g${ids.size}`, from: l.s.paint.color, to: l.t.paint.color };
        ids.set(key, g);
      }
      byLink.set(l.id, g.id);
    }
    return { list: [...ids.values()], byLink };
  }, [links, uid]);

  const pad = 8;
  const STEP = 0.07; // entrance stagger per column, seconds
  const ICON = 16;
  return (
    <div className="sankey" ref={wrapRef} onPointerLeave={() => setHover(null)}>
      <svg
        key={`${graph.from}-${graph.to}`}
        width={drawW}
        height={height + pad * 2}
        viewBox={`0 ${-pad} ${drawW} ${height + pad * 2}`}
        role="group"
        aria-label={`Money flow, ${formatMoney(total)} in total. Each node is a button that lists its transactions.`}
        className="sankey-svg"
      >
        <defs>
          {grads.list.map((g) => (
            <linearGradient key={g.id} id={g.id} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" style={{ stopColor: g.from }} />
              <stop offset="1" style={{ stopColor: g.to }} />
            </linearGradient>
          ))}
        </defs>
        <g className="sk-links">
          {links.map((l, i) => {
            const on = touches(l);
            const sel = { type: "link", id: l.id } as const;
            const grad = grads.byLink.get(l.id);
            const style: CSSProperties = {
              fill: grad ? `url(#${grad})` : undefined,
              animationDelay: `${(l.s.depth * STEP + 0.08 + Math.min(i, 40) * 0.004).toFixed(3)}s`,
            };
            return (
              <path
                key={l.id}
                d={ribbon(l)}
                className={`sk-link ${kindClass(l.s.kind)} ${on && active ? "is-on" : ""} ${on ? "" : "is-off"}`}
                style={style}
                onPointerMove={(e) => setHover({ sel, ...point(e) })}
                onClick={() => toggle(sel)}
              >
                <title>{`${l.s.label} → ${l.t.label}: ${formatMoney(l.cents)}`}</title>
              </path>
            );
          })}
        </g>
        <g className="sk-nodes">
          {nodes.map((n) => {
            const sel = { type: "node", id: n.id } as const;
            const isSel = selected?.type === "node" && selected.id === n.id;
            const Glyph = !n.outValue ? n.paint.icon : undefined; // tiles only in the last column, where labels have room
            const iconW = Glyph ? ICON + 6 : 0;
            const tx = n.x + NODE_W + 6;
            const ty = n.y + n.h / 2;
            const amount = formatMoney(n.value, { wholeDollars: true });
            // Labels in the last column must fit the space reserved for them.
            const room = n.outValue ? 34 : Math.floor((labelRight - 20 - iconW) / 6.9) - amount.length - 1;
            const shortLabel = n.label.length > room ? `${n.label.slice(0, Math.max(6, room - 1)).trimEnd()}…` : n.label;
            const style: CSSProperties = { animationDelay: `${(n.depth * STEP).toFixed(3)}s` };
            return (
              <g
                key={n.id}
                className={`sk-node ${kindClass(n.kind)} r-${n.paint.role} ${nodeOn(n) ? "" : "is-off"} ${isSel ? "is-selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={isSel}
                aria-label={`${n.label}: ${formatMoney(n.value)}`}
                data-node-id={n.id}
                style={style}
                onPointerMove={(e) => setHover({ sel, ...point(e) })}
                onClick={() => toggle(sel)}
                onKeyDown={onKey(sel)}
                onFocus={() => setHover(null)}
              >
                <title>{`${n.label}: ${formatMoney(n.value)}`}</title>
                {/* Generous hit target: the bar plus its label. */}
                <rect x={n.x - 4} y={n.y - 3} width={NODE_W + 14 + iconW + Math.min(labelRight, (n.label.length + amount.length + 3) * 6.8)} height={Math.max(n.h + 6, LABEL_ROOM)} className="sk-hit" />
                <rect
                  x={n.x}
                  y={n.y}
                  width={NODE_W}
                  height={n.h}
                  rx={Math.min(3, n.h / 2)}
                  className="sk-bar"
                  style={{ animationDelay: style.animationDelay, fill: n.paint.color }}
                />
                {Glyph ? (
                  <g className="sk-icon" transform={`translate(${tx} ${(ty - ICON / 2).toFixed(2)})`} aria-hidden="true">
                    <rect width={ICON} height={ICON} rx={4.5} style={{ fill: n.paint.color }} />
                    <Glyph x={2.5} y={2.5} width={ICON - 5} height={ICON - 5} color={n.paint.onColor ?? "#fff"} strokeWidth={2.25} aria-hidden="true" focusable="false" />
                  </g>
                ) : null}
                <text x={tx + iconW} y={ty} dy="0.35em" className="sk-label">
                  <tspan className="sk-name">{shortLabel}</tspan>
                  <tspan className="sk-amount" dx="6">
                    {amount}
                  </tspan>
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      {hover && tip ? (
        <div
          className="chart-tooltip sankey-tip"
          role="presentation"
          style={{ left: Math.min(hover.x + 14, drawW - 240), top: Math.max(0, hover.y + 14) }}
        >
          {tip}
        </div>
      ) : null}
    </div>
  );
}

const LEGEND: Array<[SankeyRole, string]> = [
  ["income", "Money in"],
  ["account", "Accounts"],
  ["transfer", "Transfers"],
  ["invest", "Saving & investing"],
  ["debt", "Loans"],
  ["spending", "Spending, by category"],
];

/** Which colour means what. Decorative: every node also carries its own text label. */
export function SankeyLegend() {
  return (
    <div className="legend" aria-hidden="true">
      {LEGEND.map(([role, label]) => (
        <span key={role} className="legend-item">
          <i className={`legend-swatch sk-swatch r-${role}`} />
          {label}
        </span>
      ))}
    </div>
  );
}

/** A node's colour tile with its glyph (or a plain swatch), for headings beside the node's name. */
export function NodeTile({ node, size = 28 }: { node: Pick<FlowNode, "id" | "label" | "kind">; size?: number }) {
  const p = paintOf(node);
  const Glyph = p.icon;
  const style = { "--cat-size": `${size}px`, "--cat-color": p.color, "--cat-on": p.onColor ?? "#fff" } as CSSProperties;
  return (
    <span className={`cat-icon sk-tile r-${p.role}`} style={style} aria-hidden="true">
      {Glyph ? <Glyph size={Math.round(size * 0.56)} strokeWidth={2} aria-hidden="true" focusable="false" /> : null}
    </span>
  );
}
