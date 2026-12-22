"use client";

import type { ComponentType, CSSProperties } from "react";
import {
  IconBank,
  IconBill,
  IconCardPay,
  IconIncome,
  IconRepeat,
  IconStatement,
  IconSwap,
  type IconProps,
} from "@/components/Icons";
import { Money } from "@/components/ui";
import { formatPercent, normalizeConfidence } from "@/lib/format";
import { categoryMeta } from "@/lib/categories";
import { KIND_META, statusLabel, type CalendarEvent, type CalendarKind } from "./types";

type Vars = CSSProperties & Record<`--${string}`, string | number>;

interface KindVisual {
  icon: ComponentType<IconProps>;
  /** Mark colour (a semantic or category token). */
  color: string;
  /** Glyph colour on a tile of that colour. */
  on: string;
}

/** One glyph and one colour per kind. Shape and label say the same thing; colour is never alone. */
export const KIND_VISUAL: Record<CalendarKind, KindVisual> = {
  income: { icon: IconIncome, color: "var(--c-income)", on: "#fff" },
  bill: { icon: IconBill, color: "var(--cat-home)", on: "#fff" },
  subscription: { icon: IconRepeat, color: "var(--cat-leisure)", on: "#fff" },
  loan: { icon: IconBank, color: "var(--c-debt)", on: "#fff" },
  payment_due: { icon: IconCardPay, color: "var(--c-transfer)", on: "#fff" },
  statement_close: { icon: IconStatement, color: "var(--c-neutral)", on: "#fff" },
  transfer: { icon: IconSwap, color: "var(--c-transfer)", on: "#fff" },
};

/** Bills and subscriptions take their category's colour when the category is known. */
export function eventColors(e: Pick<CalendarEvent, "kind" | "category">): { color: string; on: string } {
  const base = KIND_VISUAL[e.kind];
  if ((e.kind === "bill" || e.kind === "subscription") && e.category) {
    const m = categoryMeta(e.category);
    return { color: m.color, on: m.onColor };
  }
  return { color: base.color, on: base.on };
}

/** A small shape in the kind's colour. Shape and colour both encode the kind. */
export function KindMarker({
  kind,
  size = 10,
  label = false,
  color,
}: {
  kind: CalendarKind;
  size?: number;
  label?: boolean;
  /** Overrides the kind colour (a bill coloured by its category). */
  color?: string;
}) {
  const shape = KIND_META[kind].shape;
  return (
    <svg
      className={`cal-marker cal-k-${kind}`}
      width={size}
      height={size}
      viewBox="0 0 10 10"
      style={color ? { color } : undefined}
      role={label ? "img" : undefined}
      aria-label={label ? KIND_META[kind].label : undefined}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {shape === "triangle" ? (
        <path d="M5 0.8 9.4 8.8H0.6Z" fill="currentColor" />
      ) : shape === "diamond" ? (
        <path d="M5 0.4 9.6 5 5 9.6 0.4 5Z" fill="currentColor" />
      ) : shape === "ring" ? (
        <circle cx="5" cy="5" r="3.3" fill="none" stroke="currentColor" strokeWidth="1.7" />
      ) : shape === "square" ? (
        <rect x="1" y="1" width="8" height="8" rx="2" fill="currentColor" />
      ) : (
        <circle cx="5" cy="5" r="4.1" fill="currentColor" />
      )}
    </svg>
  );
}

/** The kind's glyph on a tile in the event's colour (list rows and the day sheet). Decorative. */
export function KindTile({ event, size = 32 }: { event: Pick<CalendarEvent, "kind" | "category">; size?: number }) {
  const { icon: Glyph } = KIND_VISUAL[event.kind];
  const { color, on } = eventColors(event);
  const style: Vars = { "--cat-size": `${size}px`, "--cat-color": color, "--cat-on": on };
  return (
    <span className="cat-icon cal-tile" style={style} aria-hidden="true">
      <Glyph size={Math.round(size * 0.56)} strokeWidth={2} />
    </span>
  );
}

export function StatusPill({ event }: { event: Pick<CalendarEvent, "status" | "kind"> }) {
  const { text, tone } = statusLabel(event);
  return <span className={`badge badge-${tone} cal-status`} data-status={event.status}>{text}</span>;
}

export function EventAmount({ event }: { event: CalendarEvent }) {
  if (event.amount_cents === null) return <span className="cal-amount is-unknown">—</span>;
  return (
    <span className="cal-amount">
      {event.estimated ? <span className="cal-approx" title="Estimated">≈</span> : null}
      <Money cents={event.amount_cents} tone="inflow" sign={event.amount_cents > 0 ? "always" : "auto"} />
    </span>
  );
}

/** "Estimated · 60% confidence", only when the date or amount is a projection. */
export function confidenceText(e: CalendarEvent): string | null {
  if (!e.estimated) return null;
  const c = normalizeConfidence(e.confidence);
  return c === null ? "Estimated" : `Estimated · ${formatPercent(c)} confidence`;
}

/** One event with everything known about it (the day sheet). */
export function EventDetail({ event: e }: { event: CalendarEvent }) {
  const conf = confidenceText(e);
  return (
    <li className="cal-item" data-kind={e.kind} data-status={e.status} data-event-id={e.id}>
      <span className="cal-item-marker">
        <KindTile event={e} size={34} />
      </span>
      <div className="cal-item-main">
        <p className="cal-item-title">{e.title}</p>
        <p className="cal-item-meta">
          {KIND_META[e.kind].label}
          {e.account_name ? ` · ${e.account_name}` : ""}
        </p>
        {e.note ? <p className="cal-item-note">{e.note}</p> : null}
        {conf ? <p className="cal-item-note">{conf}</p> : null}
      </div>
      <div className="cal-item-side">
        <EventAmount event={e} />
        <StatusPill event={e} />
      </div>
    </li>
  );
}
