"use client";

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney, formatPercent } from "@/lib/format";
import { spring } from "@/lib/motion";
import { categoryMeta } from "@/lib/categories";
import { IconChevronRight } from "./Icons";
import { CategoryIcon } from "./viz/CategoryIcon";

export interface BarItem {
  key: string;
  label: string;
  cents: number;
  meta?: ReactNode;
  /** Share of the whole (0–1), shown beside the amount. */
  share?: number;
  href?: string;
  onSelect?: () => void;
  /** Category name: gives the row its icon tile and the bar its family colour. */
  category?: string | null;
  /** Explicit bar colour (CSS colour or var()); overrides the category colour. */
  color?: string;
}

/**
 * Horizontal magnitude bars scaled to the largest item. With a category, each
 * row gets the category's icon tile and its bar the family colour. Rows are links
 * or buttons when they drill down. Values are text, never colour alone. The fill
 * slides in with a transform (no width animation, so nothing reflows).
 */
export function BarList({ items, currency = "CAD", label }: { items: BarItem[]; currency?: string; label: string }) {
  const reduce = useReducedMotion();
  const max = Math.max(1, ...items.map((i) => Math.max(0, i.cents)));
  return (
    <ul className="bar-list" aria-label={label}>
      {items.map((item, i) => {
        const pct = Math.max(0, item.cents) / max;
        const color = item.color ?? (item.category !== undefined ? categoryMeta(item.category).color : undefined);
        const body = (
          <>
            <span className="bar-name">
              {item.category !== undefined ? <CategoryIcon name={item.category} size={26} /> : null}
              <span className="bar-label">{item.label}</span>
              {item.meta ? <span className="bar-meta">{item.meta}</span> : null}
            </span>
            <span className="bar-value">
              {item.share !== undefined ? (
                <span className="bar-meta">{item.share > 0 && item.share < 0.005 ? "<1%" : formatPercent(item.share)}</span>
              ) : null}
              <span className="money">{formatMoney(item.cents, { currency })}</span>
              {item.href || item.onSelect ? <IconChevronRight size={14} className="secondary" /> : null}
            </span>
            <span className={`bar-track ${item.category !== undefined ? "has-icon" : ""}`} aria-hidden="true">
              <motion.span
                className="bar-fill"
                style={color ? { background: color } : undefined}
                initial={reduce ? false : { x: "-100%" }}
                animate={{ x: `${(-100 + pct * 100).toFixed(2)}%` }}
                transition={{ ...spring, delay: reduce ? 0 : Math.min(i, 8) * 0.03 }}
              />
            </span>
          </>
        );
        return (
          <li key={item.key}>
            {item.href ? (
              <Link href={item.href} className="bar-row is-link" onClick={item.onSelect}>
                {body}
              </Link>
            ) : item.onSelect ? (
              <button
                type="button"
                className="bar-row is-link"
                onClick={item.onSelect}
                style={{ width: "calc(100% + 20px)", border: 0, background: "none", textAlign: "left", font: "inherit" }}
              >
                {body}
              </button>
            ) : (
              <div className="bar-row">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
