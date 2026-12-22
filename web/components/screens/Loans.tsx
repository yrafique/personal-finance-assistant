"use client";

import { useState, type FormEvent } from "react";
import { CategoryIcon } from "@/components/viz/CategoryIcon";
import { Rings } from "@/components/viz/Ring";
import { Page } from "@/components/Page";
import { useToast } from "@/components/Toast";
import { Card, EmptyState, InlineState, Money, PageHeader, SkeletonRows } from "@/components/ui";
import { addLoan, removeLoan } from "@/lib/api";
import { formatDayLong, formatMonth, todayISO } from "@/lib/format";
import { useCategories, useLoans } from "@/lib/hooks";
import { refreshAll } from "@/lib/plaid";
import type { Loan } from "@/lib/types";
import "./loans.css";

const sum = (rows: Loan[], f: (l: Loan) => number) => rows.reduce((s, l) => s + f(l), 0);

function LoanCard({ loan, onRemove }: { loan: Loan; onRemove: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const paid = 1 - loan.balance_cents / loan.opening_cents;
  const next = loan.schedule?.[0];
  return (
    <Card
      className="loan"
      title={
        <span className="loan-title">
          <CategoryIcon name={loan.purchase_category ?? "Loan Payment"} size={34} />
          <span>{loan.name}</span>
        </span>
      }
      subtitle={`${loan.apr}% a year, since ${formatDayLong(loan.opened_on)}`}
      action={
        confirming ? (
          <span className="loan-actions">
            <button type="button" className="btn btn-danger" onClick={onRemove}>
              Remove
            </button>
            <button type="button" className="btn btn-plain" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-plain" aria-label={`Remove ${loan.name}`} onClick={() => setConfirming(true)}>
            Remove
          </button>
        )
      }
    >
      <div className="loan-body">
        <div className="loan-progress">
          <Rings rings={[{ value: Math.max(0, paid), color: "var(--c-income)" }]} size={72} stroke={9} />
          <p>
            <strong>{Math.round(Math.max(0, paid) * 100)}% paid off</strong>
            <br />
            <span className="secondary">
              {loan.payments_made} {loan.payments_made === 1 ? "payment" : "payments"} found in your accounts
            </span>
          </p>
        </div>
        <dl className="loan-facts">
          {(
            [
              ["Still owed", loan.balance_cents],
              ["Borrowed", loan.opening_cents],
              ["Interest so far", loan.interest_paid_cents],
              ["Interest to come", loan.interest_left_cents],
            ] as const
          ).map(([label, cents]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{cents === null ? "—" : <Money cents={cents} />}</dd>
            </div>
          ))}
        </dl>
      </div>
      {loan.schedule === null ? (
        <p className="secondary">The payment does not cover the interest, so this loan is never paid off.</p>
      ) : next ? (
        <details className="flow-table">
          <summary>
            {loan.schedule.length} payments left, next on {formatDayLong(next.date)}
          </summary>
          <div className="table-scroll">
            <table className="txn-table">
              <caption className="sr-only">Payments still to come for {loan.name}</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col" className="num">
                    Payment
                  </th>
                  <th scope="col" className="num">
                    Of it, interest
                  </th>
                  <th scope="col" className="num">
                    Left after it
                  </th>
                </tr>
              </thead>
              <tbody>
                {loan.schedule.map((p) => (
                  <tr key={p.date}>
                    <td>{formatDayLong(p.date)}</td>
                    <td className="num">
                      <Money cents={p.payment_cents} />
                    </td>
                    <td className="num">
                      <Money cents={p.interest_cents} />
                    </td>
                    <td className="num">
                      <Money cents={p.balance_cents} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : (
        <p className="secondary">Paid off.</p>
      )}
    </Card>
  );
}

function AddLoan({ onDone }: { onDone: () => void }) {
  const { data: categories } = useCategories();
  const toast = useToast();
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      const loan = await addLoan({
        name: f.name,
        opened_on: f.opened_on,
        opening_cents: Math.round(Number(f.opening) * 100),
        apr: Number(f.apr),
        payment_cents: Math.round(Number(f.payment) * 100),
        match_text: f.match_text,
        purchase_category: f.purchase_category || null,
      });
      toast({ message: `${loan.name} added, ${loan.payments_made} ${loan.payments_made === 1 ? "payment" : "payments"} found` });
      await refreshAll();
      onDone();
    } catch (err) {
      setFailure((err as Error).message);
    }
  };

  return (
    <Card title="Add a loan" subtitle="Its payments are then found in your accounts, and only their interest counts as spending.">
      <form className="loan-form" onSubmit={submit}>
        <label>
          Name
          <input className="input" name="name" required maxLength={60} placeholder="Bike loan" />
        </label>
        <label>
          Date it started
          <input className="input" name="opened_on" type="date" required max={todayISO()} />
        </label>
        <label>
          Amount borrowed ($)
          <input className="input" name="opening" type="number" inputMode="decimal" required min="0.01" step="0.01" />
        </label>
        <label>
          Yearly interest rate (%)
          <input className="input" name="apr" type="number" inputMode="decimal" required min="0" max="99.99" step="0.01" />
        </label>
        <label>
          Monthly payment ($)
          <input className="input" name="payment" type="number" inputMode="decimal" required min="0.01" step="0.01" />
        </label>
        <label>
          What it paid for
          <select className="select" name="purchase_category" defaultValue="">
            <option value="">It arrived as cash in my account</option>
            {(categories ?? []).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="is-wide">
          Words your bank prints on each payment
          <input className="input" name="match_text" required minLength={4} maxLength={100} placeholder="As shown in Transactions" />
        </label>
        {failure ? (
          <p className="is-error is-wide" role="alert">
            {failure}
          </p>
        ) : null}
        <p className="is-wide loan-actions">
          <button type="submit" className="btn btn-primary">
            Add loan
          </button>
          <button type="button" className="btn btn-plain" onClick={onDone}>
            Cancel
          </button>
        </p>
      </form>
    </Card>
  );
}

export function LoansScreen() {
  const { data, error, mutate } = useLoans();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const open = (data ?? []).filter((l) => l.balance_cents > 0);
  const ends = open.map((l) => l.schedule?.at(-1)?.date ?? null);
  const last = ends.includes(null) ? null : (ends.sort().at(-1) ?? null);

  const remove = async (loan: Loan) => {
    try {
      await removeLoan(loan.id);
      toast({ message: `${loan.name} removed. Its payments count as before.` });
    } catch (err) {
      toast({ message: (err as Error).message, tone: "error" });
    }
    await refreshAll();
  };

  return (
    <Page>
      <PageHeader
        title="Loans"
        subtitle="What is left to pay, and what borrowing costs"
        actions={
          adding ? null : (
            <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
              Add a loan
            </button>
          )
        }
      />
      {adding ? <AddLoan onDone={() => setAdding(false)} /> : null}
      {error ? (
        <InlineState error={error} what="Loans" onRetry={() => mutate()} />
      ) : !data ? (
        <SkeletonRows rows={4} height={48} />
      ) : data.length === 0 ? (
        adding ? null : (
          <Card>
            <EmptyState art="cards" title="No loans yet" body="Add a loan and its payments stop counting as spending twice." />
          </Card>
        )
      ) : (
        <>
          <section className="card hero hero-3 card-hero plans-hero" aria-label="Loan totals">
            <div>
              <p className="stat-label">Still owed</p>
              <p className="hero-value">
                <Money cents={sum(open, (l) => l.balance_cents)} />
              </p>
              <p className="stat-foot">
                {open.length} open {open.length === 1 ? "loan" : "loans"}
              </p>
            </div>
            <div>
              <p className="stat-label">Every month</p>
              <p className="stat-value">
                <Money cents={sum(open, (l) => l.payment_cents)} />
              </p>
              <p className="stat-foot">Only the interest is spending</p>
            </div>
            <div>
              <p className="stat-label">All paid off</p>
              <p className="stat-value">{last ? formatMonth(last.slice(0, 7)) : "—"}</p>
              <p className="stat-foot">If every payment is made on time</p>
            </div>
          </section>
          {data.map((loan) => (
            <LoanCard key={loan.id} loan={loan} onRemove={() => remove(loan)} />
          ))}
        </>
      )}
    </Page>
  );
}
