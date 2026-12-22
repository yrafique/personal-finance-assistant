import type { CSSProperties } from "react";
import { IconAcctInvest, IconAcctLoan, IconAcctSavings, IconAcctWallet, IconBank, IconCardPay, type IconProps } from "@/components/Icons";
import { isCard } from "@/lib/accounts";
import type { Account } from "@/lib/types";

export type AccountKind = "card" | "cash" | "invest" | "loan";

export function accountKind(a: Pick<Account, "type" | "subtype">): AccountKind {
  const t = `${a.type ?? ""} ${a.subtype ?? ""}`.toLowerCase();
  if (isCard(a)) return "card";
  if (/loan|mortgage|line_of_credit/.test(t)) return "loan";
  if (/invest|rrsp|tfsa|fhsa|dpsp|resp|rrif|lira|pension|brokerage|retire/.test(t)) return "invest";
  return "cash";
}

export const KIND_LABEL: Record<AccountKind, string> = {
  card: "Credit cards",
  cash: "Bank accounts",
  invest: "Investments",
  loan: "Loans",
};

/** Semantic mark colour per kind: money movement blue, investments violet, loans orange. */
const KIND_COLOR: Record<AccountKind, string> = {
  card: "var(--c-neutral)",
  cash: "var(--c-transfer)",
  invest: "var(--c-invest)",
  loan: "var(--c-debt)",
};

function glyphFor(a: Pick<Account, "type" | "subtype">, size: number) {
  const kind = accountKind(a);
  const sub = (a.subtype ?? "").toLowerCase();
  const p: IconProps = { size, strokeWidth: 2 };
  if (kind === "card") return <IconCardPay {...p} />;
  if (kind === "loan") return <IconAcctLoan {...p} />;
  if (kind === "invest") return <IconAcctInvest {...p} />;
  if (/prepaid|wallet/.test(sub)) return <IconAcctWallet {...p} />;
  if (/saving/.test(sub)) return <IconAcctSavings {...p} />;
  return <IconBank {...p} />;
}

// ------------------------------------------------------------------ wallet gradients

export const CARD_GRADIENTS = ["indigo", "plum", "emerald", "garnet", "ocean", "graphite", "rose"] as const;

function hash(s: string): number {
  // FNV-1a, 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * One gradient per card, picked from the account id's hash. When two cards would share a
 * colour, the later id (in sorted order) steps to the next free one, so the choice stays
 * stable for a given set of cards and neighbours rarely look alike.
 */
export function cardGradients(ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<number>();
  for (const id of [...new Set(ids)].sort()) {
    let i = hash(id) % CARD_GRADIENTS.length;
    for (let step = 0; step < CARD_GRADIENTS.length && used.has(i); step++) i = (i + 1) % CARD_GRADIENTS.length;
    if (used.size < CARD_GRADIENTS.length) used.add(i);
    out.set(id, `var(--grad-card-${CARD_GRADIENTS[i]})`);
  }
  return out;
}

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** The account's type glyph on a tile (Settings-style). Cards wear their wallet gradient. Decorative. */
export function AccountGlyph({ a, gradient, size = 32 }: { a: Pick<Account, "type" | "subtype">; gradient?: string; size?: number }) {
  const kind = accountKind(a);
  const style: Vars = {
    "--acct-size": `${size}px`,
    "--acct-bg": kind === "card" && gradient ? gradient : KIND_COLOR[kind],
  };
  return (
    <span className={`acct-glyph is-${kind}`} style={style} aria-hidden="true">
      {glyphFor(a, Math.round(size * 0.56))}
    </span>
  );
}
