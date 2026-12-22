"use client";

import { useMemo, useState } from "react";
import { useAccountLookup } from "@/lib/edit";
import { formatCount, formatDay } from "@/lib/format";
import { useReconciliation } from "@/lib/hooks";
import type { Reconciliation } from "@/lib/types";
import { IconAlert, IconCheck, IconNoData } from "./Icons";
import { EmptyState, InlineState, Money, SkeletonRows } from "./ui";

type Show = "issues" | "all";
const PAGE = 20;

export type ReconState = "match" | "diff" | "unchecked";
export function reconState(r: Reconciliation): ReconState {
  if (r.diff_cents === 0) return "match";
  if (r.diff_cents !== null) return "diff";
  return "unchecked";
}

const STATUS_TEXT: Record<string, string> = {
  no_balance: "The statement prints no balances to check against",
};

function Check({ r }: { r: Reconciliation }) {
  const s = reconState(r);
  if (s === "match") {
    return (
      <span className="recon is-match" title="Opening + transactions = closing, to the cent">
        <span className="recon-badge" aria-hidden="true">
          <IconCheck size={12} />
        </span>
        <span className="recon-word">Exact</span>
        <span className="sr-only"> match</span>
      </span>
    );
  }
  if (s === "diff") {
    return (
      <span className="recon is-diff" title="Opening + transactions − closing">
        <span className="recon-badge" aria-hidden="true">
          <IconAlert size={13} strokeWidth={2.25} />
        </span>
        <Money cents={r.diff_cents!} sign="always" />
      </span>
    );
  }
  return (
    <span className="recon is-unchecked" title={STATUS_TEXT[r.status] ?? r.status}>
      <span className="recon-badge" aria-hidden="true">
        <IconNoData size={12} strokeWidth={2.25} />
      </span>
      <span>Not checked</span>
    </span>
  );
}

export function ReconciliationTable() {
  const recon = useReconciliation();
  const accounts = useAccountLookup();
  const [show, setShow] = useState<Show>("all");
  const [account, setAccount] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const all = useMemo(() => [...(recon.data ?? [])].sort((a, b) => ((a.period_end ?? "") < (b.period_end ?? "") ? 1 : -1)), [recon.data]);
  const counts = useMemo(() => {
    const c = { match: 0, diff: 0, unchecked: 0 };
    for (const r of all) c[reconState(r)]++;
    return c;
  }, [all]);
  const rows = all.filter((r) => (!account || String(r.account_id) === account) && (show === "all" || reconState(r) !== "match"));
  const ids = [...new Set(all.map((r) => String(r.account_id)))];

  if (recon.error) {
    return (
      <div style={{ padding: "0 20px 20px" }}>
        <InlineState error={recon.error} what="The statement check" onRetry={() => recon.mutate()} compact />
      </div>
    );
  }
  if (!recon.data) {
    return (
      <div style={{ padding: "0 20px 20px" }}>
        <SkeletonRows rows={5} height={36} />
      </div>
    );
  }
  if (!all.length) return <EmptyState art="calendar" title="No statements to check yet" />;

  return (
    <>
      <div className="recon-summary">
        <span className="recon is-match">
          <span className="recon-badge" aria-hidden="true">
            <IconCheck size={12} />
          </span>
          {formatCount(counts.match)} exact
        </span>{" "}
        <span className={`recon ${counts.diff ? "is-diff" : "is-unchecked"}`}>
          <span className="recon-badge" aria-hidden="true">
            <IconAlert size={13} strokeWidth={2.25} />
          </span>
          {formatCount(counts.diff)} {counts.diff === 1 ? "differs" : "differ"}
        </span>{" "}
        <span className="recon is-unchecked">
          <span className="recon-badge" aria-hidden="true">
            <IconNoData size={12} strokeWidth={2.25} />
          </span>
          {formatCount(counts.unchecked)} can’t be checked
        </span>
      </div>
      <div className="filters recon-filters">
        <select
          className="select"
          aria-label="Statement account"
          value={account}
          onChange={(e) => {
            setAccount(e.target.value);
            setLimit(PAGE);
          }}
        >
          <option value="">All accounts</option>
          {ids.map((id) => (
            <option key={id} value={id}>
              {accounts.label(id)}
            </option>
          ))}
        </select>
        <div className="segmented" role="group" aria-label="Which statements">
          <button
            type="button"
            aria-pressed={show === "all"}
            onClick={() => {
              setShow("all");
              setLimit(PAGE);
            }}
          >
            All
          </button>
          <button
            type="button"
            aria-pressed={show === "issues"}
            onClick={() => {
              setShow("issues");
              setLimit(PAGE);
            }}
          >
            Not exact
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyState
          art="done"
          title="Every statement here matches"
          body="Opening balance plus transactions equals the closing balance on each one."
        />
      ) : (
        <div className="table-scroll">
          <table className="txn-table recon-table">
            <caption className="sr-only">Statement reconciliation</caption>
            <thead>
              <tr>
                <th scope="col">Statement</th>
                <th scope="col" className="num">
                  Opening
                </th>
                <th scope="col" className="num">
                  Transactions
                </th>
                <th scope="col" className="num">
                  Closing
                </th>
                <th scope="col" className="num">
                  Check
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((r) => (
                <tr key={`${r.account_id}-${r.period_start}-${r.period_end}-${r.file ?? ""}`} data-state={reconState(r)}>
                  <td className="c-desc">
                    <div className="txn-merchant">{accounts.label(r.account_id)}</div>
                    <div className="txn-raw">
                      {r.period_start ? `${formatDay(r.period_start)} – ` : ""}
                      {formatDay(r.period_end)}
                    </div>
                  </td>
                  <td className="num c-open">
                    {r.opening_cents === null ? <span className="secondary">—</span> : <Money cents={r.opening_cents} />}
                  </td>
                  <td className="num c-sum">
                    {r.ledger_sum_cents === null ? (
                      <span className="secondary">—</span>
                    ) : (
                      <Money cents={r.ledger_sum_cents} sign="always" />
                    )}
                  </td>
                  <td className="num c-close">
                    {r.closing_cents === null ? <span className="secondary">—</span> : <Money cents={r.closing_cents} />}
                  </td>
                  <td className="num c-check">
                    <Check r={r} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="table-footer">
        <span className="money">
          {formatCount(Math.min(limit, rows.length))} of {formatCount(rows.length)}
        </span>
        {rows.length > limit ? (
          <button type="button" className="btn btn-plain" onClick={() => setLimit(limit + PAGE * 2)}>
            Show more
          </button>
        ) : null}
      </div>
    </>
  );
}
