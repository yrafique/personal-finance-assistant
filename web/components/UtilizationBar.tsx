"use client";

import { formatPercent } from "@/lib/format";
import { utilLevel, utilization } from "@/lib/accounts";
import type { Account } from "@/lib/types";
import { IconAlert, IconWarning } from "./Icons";
import { Money } from "./ui";

/** How much of a card's limit is in use: a bar plus the percentage in words (never colour alone). */
export function UtilizationBar({ a, compact = false }: { a: Account; compact?: boolean }) {
  const u = utilization(a);
  if (u === null) {
    // A limit with no reported balance: keep the bar's place, empty, and say why.
    if (!a.credit_limit_cents || a.credit_limit_cents <= 0) return null;
    return (
      <div className={`util is-unknown ${compact ? "is-compact" : ""}`}>
        <span className="util-track" role="img" aria-label={`${a.name} credit used: unknown, no balance reported yet`}>
          <span className="util-fill" style={{ width: 0 }} />
        </span>
        <span className="util-text">
          <span>
            Usage unknown <span className="secondary">· no balance reported yet</span>
          </span>
        </span>
      </div>
    );
  }
  const level = utilLevel(u);
  const label = level === "critical" ? "Near the limit" : level === "high" ? "High" : null;
  return (
    <div className={`util ${compact ? "is-compact" : ""}`}>
      <span
        className="util-track"
        role="meter"
        aria-label={`${a.name} credit used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(u * 100)}
        aria-valuetext={`${formatPercent(u)} of the limit used`}
      >
        <span className={`util-fill is-${level}`} style={{ width: `${Math.min(100, u * 100).toFixed(1)}%` }} />
      </span>
      <span className={`util-text is-${level}`}>
        {label ? (level === "critical" ? <IconAlert size={14} /> : <IconWarning size={14} />) : null}
        <span>
          <strong>{formatPercent(u)}</strong> used{label ? ` · ${label}` : ""}
        </span>
        {!compact ? (
          <span className="secondary">
            {" "}
            of <Money cents={a.credit_limit_cents!} wholeDollars />
          </span>
        ) : null}
      </span>
    </div>
  );
}
