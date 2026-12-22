import type { CSSProperties } from "react";
import { categoryMeta, FAMILIES, SPENDING_FAMILY_ORDER } from "@/lib/categories";

type Vars = CSSProperties & Record<`--${string}`, string | number>;

const SKIP = new Set(["the", "and", "of", "inc", "ltd", "co", "&", "-", "*"]);

/** Up to two initials from a merchant name: "Maple Court" → "MC", "RONA" → "RO". */
export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s&*-]/gu, " ")
    .split(/[\s*-]+/)
    .filter((w) => w && !SKIP.has(w.toLowerCase()));
  if (words.length === 0) return "?";
  if (words.length === 1) {
    const w = words[0];
    return (w.length > 1 && w === w.toUpperCase() ? w.slice(0, 2) : w.slice(0, 1)).toUpperCase();
  }
  return (words[0][0] + words[1][0]).toUpperCase();
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A merchant's coloured initials. The colour is the category's colour when the
 * category is known, so a merchant reads as part of its family; otherwise a
 * stable colour picked from the merchant name. Decorative: the name is always shown beside it.
 */
export function Monogram({
  name,
  category,
  size = 32,
  className = "",
}: {
  name: string;
  category?: string | null;
  size?: number;
  className?: string;
}) {
  const fam = category
    ? categoryMeta(category).family
    : FAMILIES[SPENDING_FAMILY_ORDER[hash(name.toLowerCase()) % (SPENDING_FAMILY_ORDER.length - 1)]];
  const style: Vars = { "--mono-size": `${size}px`, "--mono-color": fam.color, "--mono-on": fam.onColor };
  return (
    <span className={`monogram ${className}`} style={style} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
