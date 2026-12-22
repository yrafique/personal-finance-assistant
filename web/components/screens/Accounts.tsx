"use client";

import { useMemo, type CSSProperties } from "react";
import { IconAlert, IconCheck, IconWarning } from "@/components/Icons";
import { Page } from "@/components/Page";
import { ConnectedBanks } from "@/components/ConnectedBanks";
import { ReconciliationTable } from "@/components/ReconciliationTable";
import { Badge, Card, EmptyState, InlineState, Money, PageHeader, SkeletonRows } from "@/components/ui";
import { coverageCells, coverageStatus, type CellState, type CoverageStatus } from "@/lib/coverage";
import { daysBetween, formatDayLong, formatMonth, formatMonthShort, todayISO } from "@/lib/format";
import { useAccounts, useCoverage } from "@/lib/hooks";
import { isDebt } from "@/lib/accounts";
import type { Account } from "@/lib/types";
import { AccountGlyph, KIND_LABEL, accountKind, cardGradients, type AccountKind } from "@/components/viz/AccountGlyph";
import { BankBalanceNote } from "@/components/viz/BankBalanceNote";
import { WalletCard } from "@/components/viz/WalletCard";
import "./accounts.css";

const TYPE_LABELS: Record<string, string> = {
  chequing: "Chequing",
  checking: "Chequing",
  savings: "Savings",
  credit_card: "Credit card",
  credit: "Credit card",
  investment: "Investment",
  depository: "Bank account",
  prepaid: "Prepaid",
  "credit card": "Credit card",
  loan: "Loan",
  line_of_credit: "Line of credit",
  rrsp: "RRSP",
  tfsa: "TFSA",
  fhsa: "FHSA",
  dpsp: "DPSP",
  resp: "RESP",
};
const typeLabel = (a: Account) => {
  const t = (a.subtype || a.type || "").toLowerCase();
  return TYPE_LABELS[t] ?? TYPE_LABELS[a.type] ?? t.replace(/_/g, " ");
};

/** What a debt balance means. Loans are stored as negative balances, so any non-zero loan balance is owed. */
function debtWord(a: Account, cents: number) {
  if (accountKind(a) === "loan") return cents === 0 ? "Paid off · " : "Owed · ";
  return cents > 0 ? "Owed · " : cents < 0 ? "Credit in your favour · " : "Paid off · ";
}

function AccountCard({ a, today }: { a: Account; today: string }) {
  const age = a.as_of ? daysBetween(a.as_of, today) : null;
  const kind = accountKind(a);
  return (
    <article className={`card account-card acct-card is-${kind}`}>
      <p className="account-inst">
        <AccountGlyph a={a} size={30} />
        <span className="acct-inst-name">{a.institution}</span>
      </p>
      <h3 className="account-name">{a.name}</h3>
      <p>
        <Badge>{typeLabel(a)}</Badge>
      </p>
      <p className="account-balance">
        {a.balance_cents === null ? (
          <span className="secondary">—</span>
        ) : (
          <Money cents={a.balance_cents} currency={a.currency} sign={isDebt(a) ? "never" : "auto"} />
        )}
      </p>
      <p className="account-foot">
        {a.balance_cents !== null && isDebt(a) ? debtWord(a, a.balance_cents) : ""}
        {a.balance_cents === null ? (
          "No balance reported yet"
        ) : a.as_of ? (
          `As of ${formatDayLong(a.as_of)}`
        ) : (
          "Balance date unknown"
        )}
        {age !== null && age > 31 ? (
          <>
            {" "}
            · <span className="acct-stale">{age} days old</span>
          </>
        ) : null}
      </p>
      <BankBalanceNote a={a} />
    </article>
  );
}

const KIND_ORDER: AccountKind[] = ["card", "cash", "invest", "loan"];

function Balances({ accounts, today, grads }: { accounts: Account[]; today: string; grads: Map<string, string> }) {
  const groups = KIND_ORDER.map((k) => ({ kind: k, rows: accounts.filter((a) => accountKind(a) === k) })).filter((g) => g.rows.length);
  return (
    <>
      {groups.map((g) => (
        <section key={g.kind} className="acct-group" aria-labelledby={`acct-group-${g.kind}`}>
          <h2 className="acct-group-title" id={`acct-group-${g.kind}`}>
            {KIND_LABEL[g.kind]} <span className="acct-group-count">{g.rows.length}</span>
          </h2>
          <div className={`account-grid stagger ${g.kind === "card" ? "wallet-grid" : ""}`}>
            {g.rows.map((a) =>
              g.kind === "card" ? (
                <WalletCard key={String(a.id)} a={a} today={today} gradient={grads.get(String(a.id)) ?? "var(--grad-card-graphite)"} />
              ) : (
                <AccountCard key={String(a.id)} a={a} today={today} />
              ),
            )}
          </div>
        </section>
      ))}
    </>
  );
}

const CELL_LABEL: Record<CellState, string> = {
  covered: "Imported",
  partial: "Partly covered",
  missing: "Missing",
  overdue: "Overdue",
  pending: "Not due yet",
  none: "Before first statement",
};

function CoverageRow({ s, today, acct, gradient }: { s: CoverageStatus; today: string; acct?: Account; gradient?: string }) {
  const cells = coverageCells(s, today);
  return (
    <div className="coverage-row" role="group" aria-label={`Statement coverage for ${s.name}`}>
      <div className="coverage-head">
        {acct ? <AccountGlyph a={acct} gradient={gradient} size={30} /> : <span className="acct-glyph is-blank" aria-hidden="true" />}
        <div className="coverage-id">
          <p className="coverage-name">{s.name}</p>
          <p className="coverage-sub">{s.lastEnd ? `Statements through ${formatDayLong(s.lastEnd)}` : "No statements imported"}</p>
          {s.issues ? (
            <p className="coverage-pill is-issue">
              {[
                s.gaps.length ? `${s.gaps.length} ${s.gaps.length === 1 ? "gap" : "gaps"}` : null,
                s.stale ? "Overdue" : null,
                !s.lastEnd ? "No statements" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : (
            <p className="coverage-pill is-ok">
              <IconCheck size={12} /> Complete
            </p>
          )}
        </div>
      </div>
      <div>
        <div className="timeline">
          {cells.map((c, i) => (
            <span
              key={c.month}
              className={`tl-cell is-${c.state === "overdue" ? "missing" : c.state}`}
              style={{ "--i": i } as CSSProperties}
              title={`${formatMonth(c.month)}: ${c.detail}`}
            >
              <span className="sr-only">
                {formatMonth(c.month)}: {c.detail}
              </span>
            </span>
          ))}
        </div>
        <div className="timeline-labels" aria-hidden="true">
          {cells.map((c) => (
            <span key={c.month}>{formatMonthShort(c.month)}</span>
          ))}
        </div>
        <ul className="gap-list">
          {s.gaps.map((g) => (
            <li key={`${g.start}-${g.end}`} className="is-missing">
              <IconAlert size={15} />
              <span>
                Missing {formatDayLong(g.start)} to {formatDayLong(g.end)}
              </span>
            </li>
          ))}
          {s.stale ? (
            <li className="is-stale">
              <IconWarning size={15} />
              <span>
                No statement since {formatDayLong(s.lastEnd)} ({s.daysSince} days). The next one is overdue.
              </span>
            </li>
          ) : null}
          {!s.lastEnd ? (
            <li className="is-stale">
              <IconWarning size={15} />
              <span>No statements imported for this account.</span>
            </li>
          ) : null}
          {s.issues === 0 ? (
            <li className="is-ok">
              <IconCheck size={15} />
              <span style={{ color: "var(--label-2)" }}>Complete. The next statement isn’t due yet.</span>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}

function Legend() {
  const items: Array<[string, string]> = [
    ["covered", CELL_LABEL.covered],
    ["partial", CELL_LABEL.partial],
    ["missing", "Missing or overdue"],
    ["pending", CELL_LABEL.pending],
  ];
  return (
    <div className="legend" aria-hidden="true">
      {items.map(([k, label]) => (
        <span key={k} className="legend-item">
          <span className={`tl-cell is-${k} is-swatch`} />
          {label}
        </span>
      ))}
    </div>
  );
}

export function AccountsScreen() {
  const accounts = useAccounts();
  const coverage = useCoverage();
  const today = todayISO();
  const statuses = (coverage.data ?? []).map((c) => coverageStatus(c, today));
  const issues = statuses.reduce((s, c) => s + c.issues, 0);
  const byId = useMemo(() => new Map((accounts.data ?? []).map((a) => [String(a.id), a])), [accounts.data]);
  const grads = useMemo(
    () => cardGradients((accounts.data ?? []).filter((a) => accountKind(a) === "card").map((a) => String(a.id))),
    [accounts.data],
  );

  return (
    <Page>
      <PageHeader title="Accounts" subtitle="Balances, and which statements have been imported" />

      <section aria-label="Balances" className="acct-balances">
        {accounts.error ? (
          <InlineState error={accounts.error} what="Accounts" onRetry={() => accounts.mutate()} />
        ) : !accounts.data ? (
          <div className="account-grid wallet-grid">
            <SkeletonRows rows={1} height={196} />
            <SkeletonRows rows={1} height={196} />
            <SkeletonRows rows={1} height={196} />
          </div>
        ) : accounts.data.length === 0 ? (
          <Card>
            <EmptyState art="cards" title="No accounts yet" body="Import a statement or connect a bank to add one." />
          </Card>
        ) : (
          <Balances accounts={accounts.data} today={today} grads={grads} />
        )}
      </section>

      {/* The balances grid's height is only known once accounts load; the cards below wait
          for it, so they are never pushed down (layout shift) when it fills in. */}
      {accounts.data === undefined && accounts.error === undefined ? null : (
        <>
          <ConnectedBanks />

          <Card
            id="reconciliation"
            className="is-flush"
            title="Statement check"
            subtitle="Each statement’s opening balance plus its transactions should equal its closing balance"
          >
            <ReconciliationTable />
          </Card>

          <Card
            id="coverage"
            title="Statement coverage"
            subtitle={
              coverage.data
                ? issues
                  ? `${issues} ${issues === 1 ? "gap" : "gaps"} to fill. Totals for those months are missing these accounts.`
                  : "Every statement is in. Totals are complete."
                : "The last 12 months, by account"
            }
          >
            {coverage.data && statuses.length ? (
              <div style={{ marginBottom: 6 }}>
                <Legend />
              </div>
            ) : null}
            {coverage.error ? (
              <InlineState error={coverage.error} what="Coverage" onRetry={() => coverage.mutate()} compact />
            ) : !coverage.data ? (
              <SkeletonRows rows={4} height={56} />
            ) : statuses.length === 0 ? (
              <EmptyState art="calendar" title="No statements yet" />
            ) : (
              <div>
                {[...statuses]
                  .sort((a, b) => b.issues - a.issues)
                  .map((s) => (
                    <CoverageRow key={s.accountId} s={s} today={today} acct={byId.get(s.accountId)} gradient={grads.get(s.accountId)} />
                  ))}
              </div>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}
