import type { CategoryTotal, Flow, MonthTotal, Summary } from "./types";

export const FLOW_LABELS: Record<Flow, string> = {
  spend: "Spending",
  income: "Income",
  refund: "Refund",
  card_payment: "Card payment",
  own_transfer: "Transfer between accounts",
  investment_transfer: "Investment transfer",
  retirement_withdrawal: "Retirement withdrawal",
  loan_proceeds: "Loan proceeds",
};

export const FLOW_EXPLAINERS: Partial<Record<Flow, string>> = {
  card_payment: "Paying a card balance. The purchases were already counted when you made them.",
  own_transfer: "Money moved between your own accounts. Nothing left your hands.",
  investment_transfer: "Money moved into investments. It is saved, not spent.",
  retirement_withdrawal: "Money taken out of a retirement account.",
  loan_proceeds: "Money received from a loan. Not earnings.",
};

/** Who decided a transaction's category (the engine's `method`). */
export const METHOD_LABELS: Record<string, string> = {
  manual: "You",
  correction: "You",
  rule: "A rule",
  alias: "A merchant seen before",
  embedding: "A near-identical merchant",
  local_llm: "The on-device model",
  claude: "Claude",
};

export function flowLabel(flow: string | null | undefined): string {
  if (!flow) return "Unknown";
  return (FLOW_LABELS as Record<string, string>)[flow] ?? flow.replace(/_/g, " ");
}

/** Only spend and refund count as spending. Card payments and transfers never do. */
export function countsAsSpending(flow: string | null | undefined): boolean {
  return flow === "spend" || flow === "refund";
}

/**
 * The contract does not pin the sign of spend totals. The UI accepts either
 * convention: if any spend figure is negative, spend is "money out" (negative);
 * otherwise totals are positive magnitudes. Returned values are positive amounts spent.
 */
export function spendIsNegative(summary: Pick<Summary, "spend_cents" | "by_category">): boolean {
  if (summary.spend_cents < 0) return true;
  if (summary.spend_cents > 0) return false;
  return summary.by_category.some((c) => c.cents < 0);
}

export function spentTotal(summary: Summary): number {
  return Math.abs(summary.spend_cents);
}

export function spentByCategory(summary: Summary): Array<CategoryTotal & { spent: number }> {
  const neg = spendIsNegative(summary);
  return summary.by_category
    .map((c) => ({ ...c, spent: neg ? -c.cents : c.cents }))
    .sort((a, b) => b.spent - a.spent);
}

export function monthSpent(m: Pick<MonthTotal, "spend_cents">): number {
  return Math.abs(m.spend_cents);
}

export function monthIncome(m: Pick<MonthTotal, "income_cents">): number {
  return Math.abs(m.income_cents);
}
