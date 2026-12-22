"use client";

import { useCategories } from "@/lib/hooks";
import { CategoryIcon } from "./viz/CategoryIcon";

/**
 * A native select (fast, keyboard and screen-reader friendly, native picker on
 * phones). With `withIcon` the category's glyph sits inside it, so the family
 * colour is visible at a glance; the name stays real text in the select.
 */
export function CategorySelect({
  value,
  onChange,
  label,
  className = "select-inline",
  disabled,
  withIcon = false,
}: {
  value: string | null;
  onChange: (category: string) => void;
  label: string;
  className?: string;
  disabled?: boolean;
  withIcon?: boolean;
}) {
  const { data } = useCategories();
  const current = value ?? "Uncategorized";
  const options = data ? (data.includes(current) ? data : [current, ...data]) : [current];
  const uncategorized = !value || value === "Uncategorized";
  const select = (
    <select
      className={`${className} ${uncategorized ? "is-uncategorized" : ""} ${withIcon ? "has-icon" : ""}`}
      aria-label={label}
      value={current}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  );
  if (!withIcon) return select;
  return (
    <span className="cat-select">
      <CategoryIcon name={current} size={20} className="cat-select-icon" />
      {select}
    </span>
  );
}
