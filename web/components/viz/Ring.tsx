"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

export interface RingSpec {
  /** Progress, 1 = a full ring. Values over 1 draw a second lap, Fitness-style. */
  value: number;
  /** Mark colour (a CSS colour or var()). */
  color: string;
}

const springIn = { type: "spring" as const, bounce: 0, visualDuration: 0.9 };

/**
 * Activity-ring progress: one or more concentric rings, outermost first.
 * Purely visual: the parent gives it an accessible name (role="img" + label) or
 * puts the same number in text beside it.
 */
export function Rings({
  rings,
  size = 64,
  stroke = 8,
  gap = 2,
  label,
  children,
  delay = 0,
}: {
  rings: RingSpec[];
  size?: number;
  stroke?: number;
  gap?: number;
  /** Accessible description. Omit when the same numbers are in visible text nearby. */
  label?: string;
  children?: ReactNode;
  delay?: number;
}) {
  const reduce = useReducedMotion();
  const c = size / 2;
  return (
    <span className="ring-wrap" style={{ width: size, height: size }} role={label ? "img" : undefined} aria-label={label}>
      <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
        <g transform={`rotate(-90 ${c} ${c})`}>
          {rings.map((r, i) => {
            const radius = c - stroke / 2 - i * (stroke + gap);
            if (radius <= stroke / 2) return null;
            const v = Number.isFinite(r.value) ? Math.max(0, r.value) : 0;
            const first = Math.min(1, v);
            const lap = Math.min(1, Math.max(0, v - 1));
            const t = { ...springIn, delay: reduce ? 0 : delay + i * 0.08 };
            return (
              <g key={i}>
                <circle className="ring-track" cx={c} cy={c} r={radius} fill="none" stroke={r.color} strokeWidth={stroke} />
                {first > 0.001 ? (
                  <motion.circle
                    cx={c}
                    cy={c}
                    r={radius}
                    fill="none"
                    stroke={r.color}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    initial={reduce ? false : { pathLength: 0 }}
                    animate={{ pathLength: first }}
                    transition={t}
                  />
                ) : null}
                {lap > 0.001 ? (
                  <motion.circle
                    className="ring-lap"
                    cx={c}
                    cy={c}
                    r={radius}
                    fill="none"
                    stroke={r.color}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    initial={reduce ? false : { pathLength: 0 }}
                    animate={{ pathLength: lap }}
                    transition={{ ...t, delay: (t.delay ?? 0) + (reduce ? 0 : 0.5) }}
                  />
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
      {children ? <span className="ring-center">{children}</span> : null}
    </span>
  );
}
