import type { Account } from "./types";

/** Credit cards and loans report what is owed as a positive balance. */
export const isDebt = (a: Pick<Account, "type" | "subtype">) =>
  /credit|loan|line_of_credit|mortgage/.test(`${a.type ?? ""} ${a.subtype ?? ""}`.toLowerCase());
export const isCard = (a: Pick<Account, "type" | "subtype">) =>
  /credit/.test(`${a.type ?? ""} ${a.subtype ?? ""}`.toLowerCase());

/** Share of the limit in use (0–1+), or null when either side is unknown. */
export function utilization(a: Account): number | null {
  const limit = a.credit_limit_cents;
  if (!limit || limit <= 0 || a.balance_cents === null || a.balance_cents === undefined) return null;
  return Math.max(0, a.balance_cents) / limit;
}

export type UtilLevel = "ok" | "moderate" | "high" | "critical";
export const UTIL_WARN = 0.7;
export const UTIL_CRITICAL = 0.9;
export function utilLevel(u: number): UtilLevel {
  if (u >= UTIL_CRITICAL) return "critical";
  if (u >= UTIL_WARN) return "high";
  if (u >= 0.3) return "moderate";
  return "ok";
}
