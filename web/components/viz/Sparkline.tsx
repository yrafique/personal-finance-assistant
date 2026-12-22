"use client";

import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";

/**
 * A 12-point-ish trend line for stat tiles: 2px line, a 10% wash under it and an
 * end dot with a surface ring. Decorative: the tile states the number in text.
 */
export function Sparkline({
  values,
  width = 120,
  height = 32,
  color = "currentColor",
  ringColor = "var(--surface)",
  className = "",
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  ringColor?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const id = useId().replace(/:/g, "");
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length < 2) return <svg className={`sparkline ${className}`} width={width} height={height} aria-hidden="true" />;
  const pad = 4;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const x = (i: number) => pad + (i * (width - pad * 2)) / (pts.length - 1);
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${height} L${x(0).toFixed(1)},${height} Z`;
  const lx = x(pts.length - 1);
  const ly = y(pts[pts.length - 1]);
  const t = { type: "spring" as const, bounce: 0, visualDuration: 0.9 };
  return (
    <svg className={`sparkline ${className}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`sg${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.22} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <motion.path
        d={area}
        fill={`url(#sg${id})`}
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: reduce ? 0 : 0.35 }}
      />
      <motion.path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduce ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={t}
      />
      <motion.circle
        cx={lx}
        cy={ly}
        r={3.5}
        fill={color}
        stroke={ringColor}
        strokeWidth={2}
        initial={reduce ? false : { opacity: 0, scale: 0.4 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ ...t, delay: reduce ? 0 : 0.55 }}
        style={{ transformOrigin: `${lx}px ${ly}px` }}
      />
    </svg>
  );
}
