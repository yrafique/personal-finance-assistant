"use client";

import { formatMonth } from "@/lib/format";
import { IconChevronLeft, IconChevronRight } from "./Icons";

/** Previous / month menu / next. `months` is newest first. */
export function MonthPicker({
  month,
  months,
  onChange,
  allowAll = false,
  placeholder = "Loading…",
}: {
  month: string | null;
  months: string[];
  onChange: (m: string) => void;
  allowAll?: boolean;
  /** Shown while there are no months: "Loading…", or "No months" once loading is over. */
  placeholder?: string;
}) {
  const idx = month ? months.indexOf(month) : -1;
  const older = idx >= 0 ? months[idx + 1] : undefined;
  const newer = idx > 0 ? months[idx - 1] : undefined;
  const options = month && !months.includes(month) && month !== "all" ? [month, ...months] : months;

  return (
    <div className="month-picker" role="group" aria-label="Month">
      <button
        type="button"
        className="icon-btn is-small"
        aria-label={older ? `Previous month, ${formatMonth(older)}` : "Previous month"}
        disabled={!older}
        onClick={() => older && onChange(older)}
      >
        <IconChevronLeft size={18} />
      </button>
      <select
        className="select"
        aria-label="Choose month"
        value={month ?? ""}
        onChange={(e) => onChange(e.target.value)}
        disabled={!months.length}
      >
        {!months.length ? <option value="">{placeholder}</option> : null}
        {allowAll ? <option value="all">All months</option> : null}
        {options.map((m) => (
          <option key={m} value={m}>
            {formatMonth(m)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="icon-btn is-small"
        aria-label={newer ? `Next month, ${formatMonth(newer)}` : "Next month"}
        disabled={!newer}
        onClick={() => newer && onChange(newer)}
      >
        <IconChevronRight size={18} />
      </button>
    </div>
  );
}
