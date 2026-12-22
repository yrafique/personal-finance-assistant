"use client";

import type { CSSProperties } from "react";
import { KIND_VISUAL } from "./parts";
import { KINDS, KIND_META, type CalendarKind } from "./types";

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** Toggle chips, one per kind. An empty selection means everything is shown. */
export function KindFilter({
  selected,
  counts,
  onChange,
}: {
  selected: Set<CalendarKind>;
  counts: Map<CalendarKind, number>;
  onChange: (next: Set<CalendarKind>) => void;
}) {
  const all = selected.size === 0;
  const toggle = (k: CalendarKind) => {
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    onChange(next.size === KINDS.length ? new Set() : next);
  };
  return (
    <div className="cal-filters" role="group" aria-label="Show">
      <button type="button" className="cal-chip" aria-pressed={all} onClick={() => onChange(new Set())}>
        All
      </button>
      {KINDS.map((k) => {
        const n = counts.get(k) ?? 0;
        const { icon: Glyph, color, on } = KIND_VISUAL[k];
        const style: Vars = { "--cat-size": "20px", "--cat-color": color, "--cat-on": on };
        return (
          <button
            key={k}
            type="button"
            className="cal-chip"
            data-kind={k}
            aria-pressed={selected.has(k)}
            onClick={() => toggle(k)}
          >
            <span className="cat-icon is-round cal-chip-icon" style={style} aria-hidden="true">
              <Glyph size={12} strokeWidth={2.25} />
            </span>
            {KIND_META[k].plural}
            {n ? <span className="cal-chip-count">{n}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
