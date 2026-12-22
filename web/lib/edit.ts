"use client";

import { useCallback, useMemo } from "react";
import { useSWRConfig } from "swr";
import { useToast } from "@/components/Toast";
import { patchTransaction } from "./api";
import { useAccounts } from "./hooks";
import type { Account, Transaction, TransactionPage, TransactionPatch } from "./types";

const sameId = (a: Transaction["id"], b: Transaction["id"]) => String(a) === String(b);
const isKey = (prefix: string) => (key: unknown) => typeof key === "string" && key.startsWith(prefix);
const isTxnListKey = isKey("/api/transactions");

/** Everything computed from transactions: refreshed after an edit lands. */
const isAggregateKey = (key: unknown) => isKey("/api/")(key) && !isTxnListKey(key);

/**
 * Edits a transaction with an optimistic update: every cached transaction list
 * shows the change at once, the PATCH runs, and on failure the lists roll back
 * and a toast says so. Totals and the review queue refresh after it lands.
 */
export function useTransactionEditor() {
  const { mutate } = useSWRConfig();
  const toast = useToast();

  return useCallback(
    async (txn: Transaction, patch: TransactionPatch): Promise<Transaction | null> => {
      const swap = (next: (t: Transaction) => Transaction) => (page?: TransactionPage) =>
        page ? { ...page, items: page.items.map((t) => (sameId(t.id, txn.id) ? next(t) : t)) } : page;

      await mutate(isTxnListKey, swap((t) => ({ ...t, ...patch })), { revalidate: false });
      try {
        const updated = await patchTransaction(txn.id, patch);
        await mutate(isTxnListKey, swap((t) => ({ ...t, ...patch, ...updated })), { revalidate: false });
        void mutate(isAggregateKey);
        return updated;
      } catch {
        await mutate(isTxnListKey, swap(() => txn), { revalidate: false });
        toast({ message: "That change didn’t save. Nothing was changed.", tone: "error" });
        return null;
      }
    },
    [mutate, toast],
  );
}

export function accountLabel(a: Account): string {
  return a.name.length > 22 ? a.name.slice(0, 21) + "…" : a.name;
}

/** id -> account, plus a short display label. */
export function useAccountLookup() {
  const { data } = useAccounts();
  return useMemo(() => {
    const map = new Map<string, Account>();
    for (const a of data ?? []) map.set(String(a.id), a);
    return {
      accounts: data ?? [],
      get: (id: Transaction["account_id"]) => map.get(String(id)),
      label: (id: Transaction["account_id"]) => {
        const a = map.get(String(id));
        return a ? accountLabel(a) : String(id);
      },
    };
  }, [data]);
}
