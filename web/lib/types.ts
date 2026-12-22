// Shapes of the engine's API. All money is integer cents; negative means money out.

export const FLOWS = [
  "spend",
  "income",
  "refund",
  "card_payment",
  "own_transfer",
  "investment_transfer",
  "retirement_withdrawal",
  "loan_proceeds",
] as const;

export type Flow = (typeof FLOWS)[number];

/** Ids may arrive as numbers or strings; the UI always compares them as strings. */
export type Id = string | number;

export interface Health {
  ok: boolean;
  db_rows: number;
  last_import: string | null;
}

export interface Account {
  id: Id;
  institution: string;
  name: string;
  type: string;
  subtype?: string | null;
  currency: string;
  balance_cents: number | null;
  as_of: string | null;
  /** Where the balance comes from: the last statement, the bank's own feed, or the sum of the rows. */
  balance_source?: "statement" | "bank" | "ledger" | null;
  balance_fetched_at?: string | null;
  bank_as_of?: string | null;
  /** What the bank's balance includes that no synced row explains yet. */
  unsynced_cents?: number | null;
  coverage_end: string | null;
  /** Card limit, when the statement prints one. */
  credit_limit_cents?: number | null;
  transaction_count?: number;
}

export interface CategoryTotal {
  category: string;
  cents: number;
  count: number;
}

export interface FlowTotal {
  flow: Flow | string;
  cents: number;
  count: number;
}

export interface Summary {
  month: string;
  income_cents: number;
  spend_cents: number;
  net_cents: number;
  by_category: CategoryTotal[];
  by_flow: FlowTotal[];
  vs_prev: { spend_delta_cents: number; prev_month?: string; prev_spend_cents?: number } | null;
  gross_spend_cents?: number;
  refunds_cents?: number;
}

export interface MonthTotal {
  month: string;
  income_cents: number;
  spend_cents: number;
  net_cents: number;
}

export interface Transaction {
  id: Id;
  account_id: Id;
  posted_date: string;
  amount_cents: number;
  currency: string;
  description_raw: string;
  merchant: string | null;
  category: string | null;
  flow: Flow | string;
  method: string | null;
  confidence: number | null;
  /** The bank has not settled it yet, so it can still change. */
  is_pending?: boolean | number;
  note?: string | null;
}

export interface TransactionPage {
  total: number;
  items: Transaction[];
}

export type ReviewQueue = TransactionPage;

export interface TransactionPatch {
  category?: string;
  flow?: Flow;
  note?: string;
}

export interface Period {
  start: string;
  end: string;
}

export interface Coverage {
  account_id: Id;
  name: string;
  last_statement_end: string | null;
  missing_periods: Period[];
  first_statement_start: string | null;
}

export interface Recurring {
  merchant: string;
  cadence: string;
  avg_cents: number;
  monthly_cents: number;
  last_date: string;
  next_date: string | null;
  count: number;
  active?: boolean;
  category?: string | null;
}

export type Severity = "low" | "medium" | "high" | string;

export interface Anomaly {
  txn_id: Id;
  kind: string;
  severity: Severity;
  message: string;
  amount_cents: number;
  posted_date: string;
  merchant?: string | null;
}

export interface CategorizeResult {
  processed: number;
  by_method: Record<string, number>;
}

// ------------------------------------------------------------------ statements and balances

/** One statement, checked against the ledger: opening + ledger sum should equal closing. */
export interface Reconciliation {
  account_id: Id;
  period_start: string | null;
  period_end: string | null;
  opening_cents: number | null;
  closing_cents: number | null;
  ledger_sum_cents: number | null;
  /** opening + ledger_sum - closing; 0 is an exact match, null when it can't be checked. */
  diff_cents: number | null;
  status: string;
  file?: string | null;
}

// ------------------------------------------------------------------ money flow

export type FlowNodeKind = "income" | "account" | "outflow" | "category";

export interface FlowNode {
  id: string;
  label: string;
  kind: FlowNodeKind;
}

export interface FlowLink {
  source: string;
  target: string;
  cents: number;
  count: number;
}

export interface FlowGraph {
  from: string;
  to: string;
  nodes: FlowNode[];
  links: FlowLink[];
}

// ------------------------------------------------------------------ report and loans

export interface Report {
  month: string | null;
  markdown: string;
}

export interface LoanInput {
  name: string;
  opened_on: string;
  opening_cents: number;
  apr: number;
  payment_cents: number;
  /** Words the bank prints on every payment. */
  match_text: string;
  /** What the loan bought, or null when it arrived as cash. */
  purchase_category: string | null;
}

export interface LoanPayment {
  date: string;
  payment_cents: number;
  interest_cents: number;
  balance_cents: number;
}

export interface Loan extends LoanInput {
  id: string;
  balance_cents: number;
  payments_made: number;
  principal_paid_cents: number;
  interest_paid_cents: number;
  last_payment: string | null;
  /** Both null when the payment does not cover the interest, so the loan never ends. */
  interest_left_cents: number | null;
  schedule: LoanPayment[] | null;
}
