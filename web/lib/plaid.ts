// Bank sync through Plaid: types, calls, and what has to survive the trip to a bank's own sign-in page.
// The browser only ever holds a link token (minutes long). Access tokens stay encrypted in the engine.

import useSWR, { mutate } from "swr";
import { sendJSON } from "./api";

export interface BankAccount {
  id: string;
  name: string;
  mask: string | null;
  type: string;
  ignored: number;
  /** The ledger account it feeds, once chosen. */
  mapped_to: string | null;
  /** Ledger accounts it might be; sent while it waits for a choice. */
  choices?: { id: string; name: string }[];
}

export interface BankItem {
  item_id: string;
  institution: string;
  status: "ok" | "login_required" | "error";
  error: string | null;
  last_synced_at: string | null;
  accounts: BankAccount[];
}

export interface BankStatus {
  enabled: boolean;
  /** Why bank sync is off. */
  reason: string | null;
  environment: string;
  items: BankItem[];
}

export interface SyncResult {
  item_id: string;
  institution: string;
  added: number;
  duplicates: number;
  other_currency: number;
  waiting: number;
  error: string | null;
}

/** The part of Link's metadata the engine needs. */
export interface LinkMetadata {
  institution: { institution_id: string } | null;
  accounts: { mask: string | null; subtype: string | null }[];
}

export const useBanks = () => useSWR<BankStatus>("/api/plaid");

/** A sync can change every figure in the app. */
export const refreshAll = () => mutate((key) => typeof key === "string" && key.startsWith("/api/"));

export const createLinkToken = async (itemId: string | null) =>
  (await sendJSON<{ link_token: string }>("POST", "/api/plaid/link_token", { item_id: itemId })).link_token;

export const chooseAccount = (id: string, choice: string) =>
  sendJSON<BankStatus>("POST", `/api/plaid/accounts/${encodeURIComponent(id)}`, { choice });

export const disconnectBank = (id: string) => sendJSON("DELETE", `/api/plaid/items/${encodeURIComponent(id)}`, {});

/** Syncs one bank, or all; returns a sentence for the toast. */
export async function syncBanks(itemId: string | null): Promise<string> {
  const out = await sendJSON<SyncResult[]>("POST", "/api/plaid/sync", { item_id: itemId });
  const failed = out.filter((o) => o.error);
  if (failed.length) throw new Error(failed.map((o) => `${o.institution}: ${o.error}`).join(" "));
  const sum = (k: "added" | "other_currency" | "waiting") => out.reduce((s, o) => s + o[k], 0);
  if (sum("waiting")) return "Connected. Choose where each account goes to start syncing.";
  const skipped = sum("other_currency");
  return `${sum("added")} new from the bank${skipped ? `, ${skipped} in another currency skipped` : ""}`;
}

/** After Link succeeds: a new bank is exchanged first, a reconnected one only needs a sync. */
export async function finishLink(publicToken: string, metadata: LinkMetadata, itemId: string | null): Promise<string> {
  if (!itemId) {
    const made = await sendJSON<{ item_id: string }>("POST", "/api/plaid/exchange", {
      public_token: publicToken,
      institution_id: metadata.institution?.institution_id ?? null,
      accounts: metadata.accounts.map(({ mask, subtype }) => ({ mask, subtype })),
    });
    itemId = made.item_id;
  }
  return syncBanks(itemId);
}

// Many Canadian banks sign you in on their own site and send the browser back to /plaid/oauth.
// Link then reopens with the same token, so it is kept for this tab until the flow ends.
const KEY = "ledger.link";
export interface PendingLink {
  token: string;
  itemId: string | null;
}
export const rememberLink = (link: PendingLink) => sessionStorage.setItem(KEY, JSON.stringify(link));
export const forgetLink = () => sessionStorage.removeItem(KEY);
export const pendingLink = () => sessionStorage.getItem(KEY);

