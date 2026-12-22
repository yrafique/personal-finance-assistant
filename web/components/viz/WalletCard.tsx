"use client";

import type { CSSProperties } from "react";
import { IconAlert, IconCardPay, IconWarning } from "@/components/Icons";
import { Money } from "@/components/ui";
import { daysBetween, formatDayLong, formatPercent } from "@/lib/format";
import { utilLevel, utilization } from "@/lib/accounts";
import type { Account } from "@/lib/types";
import { BankBalanceNote } from "./BankBalanceNote";
import { Rings } from "./Ring";

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** A sentence about the balance's sign for a card ("Owed", "Credit in your favour"). */
function owedWord(cents: number) {
  return cents > 0 ? "Owed · " : cents < 0 ? "Credit in your favour · " : "Paid off · ";
}

/**
 * A credit card as a Wallet pass: its own gradient, the institution and name, the balance,
 * and a ring for the share of the limit in use. The ring is the meter (role="meter"); the
 * percentage and any warning are always in words beside it, never colour alone.
 */
export function WalletCard({ a, today, gradient }: { a: Account; today: string; gradient: string }) {
  const age = a.as_of ? daysBetween(a.as_of, today) : null;
  const limit = a.credit_limit_cents ?? null;
  const u = utilization(a);
  const level = u === null ? null : utilLevel(u);
  const flag = level === "critical" ? "Near the limit" : level === "high" ? "High" : null;
  const style: Vars = { "--wallet-grad": gradient };

  return (
    <article className="account-card wallet-card pressable" style={style}>
      <span className="wallet-sheen" aria-hidden="true" />
      <p className="wallet-top">
        <span className="wallet-glyph" aria-hidden="true">
          <IconCardPay size={17} strokeWidth={2} />
        </span>
        <span className="wallet-inst">{a.institution}</span>
      </p>
      <h3 className="account-name wallet-name">{a.name}</h3>

      <div className={`util wallet-util ${limit && u === null ? "is-unknown" : ""}`}>
        <div className="wallet-bal">
          <p className="wallet-label">Balance</p>
          <p className="account-balance">
            {a.balance_cents === null ? <span>—</span> : <Money cents={a.balance_cents} currency={a.currency} sign="never" />}
          </p>
        </div>
        {limit && limit > 0 ? (
          u === null ? (
            <span className="util-track wallet-ring" role="img" aria-label={`${a.name} credit used: unknown, no balance reported yet`}>
              <Rings rings={[{ value: 0, color: "#fff" }]} size={58} stroke={7} />
            </span>
          ) : (
            <span
              className="util-track wallet-ring"
              role="meter"
              aria-label={`${a.name} credit used`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(u * 100)}
              aria-valuetext={`${formatPercent(u)} of the limit used`}
            >
              <Rings rings={[{ value: u, color: "#fff" }]} size={58} stroke={7} delay={0.15} />
            </span>
          )
        ) : null}
        {limit && limit > 0 ? (
          u === null ? (
            <p className="util-text wallet-util-text">
              <span>Usage unknown · no balance reported yet</span>
            </p>
          ) : (
            <p className={`util-text wallet-util-text is-${level}`}>
              <span>
                <strong>{formatPercent(u)}</strong> used{" "}
              </span>
              {flag ? (
                <span className="wallet-flag">
                  {level === "critical" ? <IconAlert size={13} strokeWidth={2.25} /> : <IconWarning size={13} strokeWidth={2.25} />}
                  <span className="sr-only">· </span>
                  {flag}
                </span>
              ) : null}
            </p>
          )
        ) : null}
      </div>

      <div className="wallet-foot">
        {limit ? (
          a.balance_cents !== null ? (
            <p className="account-foot">
              <Money cents={Math.max(0, limit - Math.max(0, a.balance_cents))} wholeDollars /> available of{" "}
              <Money cents={limit} wholeDollars /> limit
            </p>
          ) : (
            <p className="account-foot">
              Limit <Money cents={limit} wholeDollars />
            </p>
          )
        ) : (
          <p className="account-foot">No credit limit on file</p>
        )}
        <p className="account-foot">
          {a.balance_cents !== null ? owedWord(a.balance_cents) : ""}
          {a.balance_cents === null ? "No balance reported yet" : a.as_of ? `As of ${formatDayLong(a.as_of)}` : "Balance date unknown"}
          {age !== null && age > 31 ? (
            <>
              {" "}
              · <span className="wallet-stale">{age} days old</span>
            </>
          ) : null}
        </p>
        <BankBalanceNote a={a} />
      </div>
    </article>
  );
}
