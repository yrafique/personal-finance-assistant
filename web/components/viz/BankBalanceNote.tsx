import { IconWarning } from "@/components/Icons";
import { Money } from "@/components/ui";
import { formatDayLong } from "@/lib/format";
import type { Account } from "@/lib/types";

/** For a balance the bank reported: how old it is, and any part of it no transaction explains yet. */
export function BankBalanceNote({ a }: { a: Account }) {
  if (a.balance_source !== "bank") return null;
  return (
    <>
      <p className="account-foot">
        From the bank{a.balance_fetched_at ? `, read ${formatDayLong(a.balance_fetched_at.slice(0, 10))}` : ""}
      </p>
      {a.unsynced_cents ? (
        <p className="account-foot">
          <IconWarning size={14} /> Includes <Money cents={Math.abs(a.unsynced_cents)} currency={a.currency} sign="never" /> not explained by the
          transactions here
        </p>
      ) : null}
    </>
  );
}
