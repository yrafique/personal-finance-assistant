import type { CSSProperties } from "react";
import { categoryMeta } from "@/lib/categories";

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** The category's glyph on a tile of its family colour. Decorative: always paired with the name. */
export function CategoryIcon({
  name,
  size = 28,
  round = false,
  className = "",
}: {
  name: string | null | undefined;
  size?: number;
  round?: boolean;
  className?: string;
}) {
  const m = categoryMeta(name);
  const Glyph = m.icon;
  const style: Vars = { "--cat-size": `${size}px`, "--cat-color": m.color, "--cat-on": m.onColor };
  return (
    <span className={`cat-icon ${round ? "is-round" : ""} ${className}`} style={style} aria-hidden="true">
      <Glyph size={Math.round(size * 0.56)} strokeWidth={2} aria-hidden="true" focusable="false" />
    </span>
  );
}

/** A small dot in the category's colour, for legends and dense rows. */
export function CategoryDot({ name, className = "" }: { name: string | null | undefined; className?: string }) {
  const style: Vars = { "--cat-color": categoryMeta(name).color };
  return <span className={`cat-dot ${className}`} style={style} aria-hidden="true" />;
}

/** Icon + name in a soft tinted capsule. The name is real text. */
export function CategoryChip({ name, className = "" }: { name: string | null | undefined; className?: string }) {
  const m = categoryMeta(name);
  const style: Vars = { "--cat-color": m.color };
  return (
    <span className={`cat-chip ${className}`} style={style}>
      <CategoryIcon name={name} size={20} round />
      <span>{name || "Uncategorized"}</span>
    </span>
  );
}
