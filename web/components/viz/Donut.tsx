"use client";

import { motion, useReducedMotion } from "motion/react";
import { useId, type ReactNode } from "react";

export interface DonutSlice {
  id: string;
  /** Size of the slice; negatives draw as nothing. */
  value: number;
  /** Mark colour (CSS colour or var()). */
  color: string;
}

const GAP = 2; // visible surface gap between slices, px
const ROUND = 3; // corner rounding, drawn as a same-colour round-joined stroke

const pt = (cx: number, cy: number, r: number, a: number) => `${(cx + r * Math.sin(a)).toFixed(2)},${(cy - r * Math.cos(a)).toFixed(2)}`;

/** An annular sector from angle a0 to a1 (radians, clockwise from 12 o'clock). */
function sector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(cx, cy, r1, a0)}A${r1},${r1} 0 ${large} 1 ${pt(cx, cy, r1, a1)}L${pt(cx, cy, r0, a1)}A${r0},${r0} 0 ${large} 0 ${pt(cx, cy, r0, a0)}Z`;
}

/**
 * A small hand-drawn donut. Slices sweep in clockwise (a masked pathLength draw),
 * the active slice steps outward and the rest recede. Purely visual: the svg is
 * aria-hidden and the caller always renders the same numbers as text (a legend),
 * so identity never rests on colour. Keyboard access lives on that legend.
 */
export function Donut({
  slices,
  size = 220,
  thickness = 26,
  active = null,
  onHover,
  onSelect,
  children,
}: {
  slices: DonutSlice[];
  size?: number;
  thickness?: number;
  active?: string | null;
  onHover?: (id: string | null) => void;
  onSelect?: (id: string) => void;
  /** Centre content (HTML), e.g. the total. */
  children?: ReactNode;
}) {
  const reduce = useReducedMotion();
  const maskId = `donut-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const c = size / 2;
  const pop = 5;
  const outer = c - pop - ROUND / 2;
  const inner = outer - thickness + ROUND;
  const mid = (outer + inner) / 2;
  const sum = slices.reduce((s, x) => s + Math.max(0, x.value), 0);
  const live = slices.filter((s) => s.value > 0);
  const pad = live.length > 1 ? (GAP + ROUND) / mid : 0;

  let a = 0;
  const arcs = sum
    ? live.map((s) => {
        const sweep = (s.value / sum) * Math.PI * 2;
        const a0 = a + pad / 2;
        const a1 = a + sweep - pad / 2;
        a += sweep;
        const m = (a0 + a1) / 2;
        return { ...s, a0, a1, dx: Math.sin(m) * pop, dy: -Math.cos(m) * pop };
      })
    : [];

  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false" className="donut-svg">
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={size} height={size}>
            <motion.circle
              cx={c}
              cy={c}
              r={mid}
              fill="none"
              stroke="#fff"
              strokeWidth={thickness + pop * 2 + 4}
              transform={`rotate(-90 ${c} ${c})`}
              initial={reduce ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ type: "spring", bounce: 0, visualDuration: 0.9, delay: reduce ? 0 : 0.05 }}
            />
          </mask>
        </defs>
        {sum ? null : <circle className="donut-track" cx={c} cy={c} r={mid} fill="none" strokeWidth={thickness - 2} />}
        <g mask={`url(#${maskId})`}>
          {live.length === 1 ? (
            <circle cx={c} cy={c} r={mid} fill="none" stroke={live[0].color} strokeWidth={thickness} />
          ) : (
            arcs.map((s) =>
              s.a1 - s.a0 <= 0.001 ? null : (
                <motion.path
                  key={s.id}
                  d={sector(c, c, inner, outer, s.a0, s.a1)}
                  className="donut-slice"
                  style={{ fill: s.color, stroke: s.color }}
                  strokeWidth={ROUND}
                  strokeLinejoin="round"
                  animate={{
                    x: active === s.id ? s.dx : 0,
                    y: active === s.id ? s.dy : 0,
                    opacity: active && active !== s.id ? 0.32 : 1,
                  }}
                  transition={{ type: "spring", bounce: 0, visualDuration: 0.28 }}
                  onPointerEnter={onHover ? () => onHover(s.id) : undefined}
                  onPointerLeave={onHover ? () => onHover(null) : undefined}
                  onClick={onSelect ? () => onSelect(s.id) : undefined}
                />
              ),
            )
          )}
        </g>
      </svg>
      {children ? <div className="donut-center">{children}</div> : null}
    </div>
  );
}
