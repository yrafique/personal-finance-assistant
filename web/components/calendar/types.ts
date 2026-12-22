// Shapes of /api/calendar and /api/calendar/cashflow, plus how each kind and
// status is named and drawn.

export type CalendarKind =
  | "bill"
  | "subscription"
  | "income"
  | "statement_close"
  | "payment_due"
  | "loan"
  | "transfer";

export type CalendarStatus = "upcoming" | "due_soon" | "overdue" | "paid" | "unverified";

export interface CalendarEvent {
  id: string;
  date: string;
  kind: CalendarKind;
  title: string;
  /** Integer cents: negative = money out, positive = money in, null = unknown. */
  amount_cents: number | null;
  account_id: string | null;
  account_name: string | null;
  confidence: number;
  status: CalendarStatus;
  estimated: boolean;
  note: string | null;
  cadence: string | null;
  txn_id: string | null;
  category: string | null;
}

export interface CashflowPoint {
  date: string;
  balance_cents: number;
  delta_cents: number;
}

export interface CashflowProjection {
  account_id: string | null;
  account_name: string | null;
  start_balance_cents: number | null;
  start_as_of: string | null;
  points: CashflowPoint[];
  low_point: { date: string; balance_cents: number } | null;
  first_negative_date: string | null;
  assumptions: string[];
}

/** Marker shapes, so a kind never depends on colour alone. */
export type MarkerShape = "circle" | "triangle" | "diamond" | "ring" | "square";

interface KindMeta {
  label: string;
  plural: string;
  shape: MarkerShape;
}

export const KINDS: CalendarKind[] = [
  "income",
  "bill",
  "subscription",
  "loan",
  "payment_due",
  "statement_close",
  "transfer",
];

export const KIND_META: Record<CalendarKind, KindMeta> = {
  income: { label: "Income", plural: "Income", shape: "triangle" },
  bill: { label: "Bill", plural: "Bills", shape: "circle" },
  subscription: { label: "Subscription", plural: "Subscriptions", shape: "circle" },
  loan: { label: "Loan payment", plural: "Loans", shape: "square" },
  payment_due: { label: "Card payment due", plural: "Card payments", shape: "diamond" },
  statement_close: { label: "Statement closes", plural: "Statements", shape: "ring" },
  transfer: { label: "Transfer", plural: "Transfers", shape: "square" },
};

export const isKind = (k: string): k is CalendarKind => k in KIND_META;

export type StatusTone = "neutral" | "accent" | "warning" | "critical" | "positive";

/** What a status reads as for this kind of event. Unverified is neutral, never an alarm. */
export function statusLabel(e: Pick<CalendarEvent, "status" | "kind">): { text: string; tone: StatusTone } {
  const income = e.kind === "income";
  const close = e.kind === "statement_close";
  switch (e.status) {
    case "paid":
      return { text: close ? "Closed" : income ? "Received" : "Paid", tone: "positive" };
    case "overdue":
      return { text: income ? "Late" : "Overdue", tone: "critical" };
    case "due_soon":
      return { text: close ? "Closing soon" : income ? "Soon" : "Due soon", tone: "warning" };
    case "unverified":
      return { text: "Not imported yet", tone: "neutral" };
    default:
      return { text: income ? "Expected" : "Upcoming", tone: "neutral" };
  }
}
