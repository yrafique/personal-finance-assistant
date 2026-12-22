"use client";

import { useCallback, useState } from "react";
import { IconAlert, IconBank, IconInfo, IconRefresh } from "@/components/Icons";
import { PlaidLauncher } from "@/components/PlaidLauncher";
import { useToast } from "@/components/Toast";
import { Badge, Card, EmptyState, InlineState, SkeletonRows } from "@/components/ui";
import { formatDayLong } from "@/lib/format";
import {
  chooseAccount,
  createLinkToken,
  disconnectBank,
  finishLink,
  forgetLink,
  refreshAll,
  syncBanks,
  useBanks,
  type BankAccount,
  type BankItem,
  type PendingLink,
} from "@/lib/plaid";

const STATUS: Record<BankItem["status"], { label: string; tone: "positive" | "warning" | "critical" }> = {
  ok: { label: "Connected", tone: "positive" },
  login_required: { label: "Sign in again", tone: "warning" },
  error: { label: "Error", tone: "critical" },
};

function lastSync(iso: string | null) {
  if (!iso) return "Never synced";
  const time = new Date(iso).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
  return `Synced ${formatDayLong(iso.slice(0, 10))}, ${time}`;
}

function AccountLine({ a, bank, busy, onChoose }: { a: BankAccount; bank: string; busy: boolean; onChoose: (choice: string) => void }) {
  return (
    <li>
      <span>
        {a.name}
        {a.mask ? <span className="bank-mask"> ••{a.mask}</span> : null}
      </span>
      {a.mapped_to ? (
        <span className="bank-mapped">Feeds {a.mapped_to}</span>
      ) : a.ignored ? (
        <span className="bank-mapped">Not imported</span>
      ) : (
        <select
          className="select"
          aria-label={`Where ${bank} ${a.name} goes`}
          value=""
          disabled={busy}
          onChange={(e) => onChoose(e.target.value)}
        >
          <option value="" disabled>
            Which account is this?
          </option>
          {(a.choices ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="new">A new account</option>
          <option value="ignore">Don’t import it</option>
        </select>
      )}
    </li>
  );
}

function BankRow({
  item,
  busy,
  onReconnect,
  onDisconnect,
  onChoose,
}: {
  item: BankItem;
  busy: boolean;
  onReconnect: () => void;
  onDisconnect: () => void;
  onChoose: (a: BankAccount, choice: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const status = STATUS[item.status];
  return (
    <li className="bank-row">
      <div className="bank-head">
        <span className="bank-glyph" aria-hidden="true">
          <IconBank size={18} />
        </span>
        <div className="bank-id">
          <p className="bank-name">
            {item.institution} <Badge tone={status.tone}>{status.label}</Badge>
          </p>
          <p className="bank-sub">{lastSync(item.last_synced_at)}</p>
          {item.error ? <p className="bank-error">{item.error}</p> : null}
        </div>
        <div className="bank-actions">
          {confirming ? (
            <>
              <span className="bank-confirm">Stop syncing? Imported transactions stay.</span>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={onDisconnect}>
                Disconnect
              </button>
              <button type="button" className="btn btn-plain" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              {item.status === "login_required" ? (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={onReconnect}>
                  Reconnect
                </button>
              ) : null}
              <button type="button" className="btn btn-plain" disabled={busy} onClick={() => setConfirming(true)}>
                Disconnect
              </button>
            </>
          )}
        </div>
      </div>
      {item.accounts.length ? (
        <ul className="bank-accounts">
          {item.accounts.map((a) => (
            <AccountLine key={a.id} a={a} bank={item.institution} busy={busy} onChoose={(c) => onChoose(a, c)} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function ConnectedBanks() {
  const { data, error, mutate } = useBanks();
  const toast = useToast();
  const [link, setLink] = useState<PendingLink | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  /** Runs one action at a time, says how it went, and refreshes every screen: it may have changed any figure. */
  const run = async (label: string, action: () => Promise<string | void>) => {
    setWorking(label);
    setFailure(null);
    try {
      const message = await action();
      if (message) toast({ message });
    } catch (err) {
      setFailure((err as Error).message);
    } finally {
      await refreshAll();
      setWorking(null);
    }
  };

  const connect = (itemId: string | null) =>
    run("Opening your bank’s sign-in…", async () => setLink({ token: await createLinkToken(itemId), itemId }));
  const close = useCallback((problem: string | null) => {
    setLink(null);
    forgetLink();
    setFailure(problem);
  }, []);

  const busy = working !== null;
  const items = data?.items ?? [];
  return (
    <Card
      id="connected-banks"
      title="Connected banks"
      subtitle="New transactions through Plaid, when you ask for them. Statements stay the source of truth."
      action={
        data?.enabled ? (
          <div className="bank-toolbar">
            {items.length ? (
              <button type="button" className="btn" disabled={busy} onClick={() => run("Syncing…", () => syncBanks(null))}>
                <IconRefresh size={16} /> Sync now
              </button>
            ) : null}
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => connect(null)}>
              Connect a bank
            </button>
          </div>
        ) : null
      }
    >
      {link ? (
        <PlaidLauncher
          link={link}
          onSuccess={(token, metadata) => {
            close(null);
            void run("Connecting and running the first sync…", () => finishLink(token, metadata, link.itemId));
          }}
          onExit={close}
        />
      ) : null}
      {working ? (
        <div className="bank-note" role="status">
          <IconRefresh size={18} />
          <p className="bank-note-text">{working}</p>
        </div>
      ) : null}
      {failure ? (
        <div className="bank-note is-error" role="alert">
          <IconAlert size={18} />
          <p className="bank-note-text">{failure}</p>
          <button type="button" className="btn btn-plain" onClick={() => setFailure(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
      {error ? (
        <InlineState error={error} what="Connected banks" onRetry={() => mutate()} compact />
      ) : !data ? (
        <SkeletonRows rows={1} height={64} />
      ) : items.length ? (
        <ul className="bank-list">
          {items.map((item) => (
            <BankRow
              key={item.item_id}
              item={item}
              busy={busy}
              onReconnect={() => connect(item.item_id)}
              onDisconnect={() =>
                run("Disconnecting…", async () => {
                  await disconnectBank(item.item_id);
                  return `${item.institution} disconnected`;
                })
              }
              onChoose={(a, choice) =>
                run("Saving…", async () => {
                  const after = await chooseAccount(a.id, choice);
                  const left = after.items.find((i) => i.item_id === item.item_id)?.accounts.some((x) => !x.mapped_to && !x.ignored);
                  if (!left) return syncBanks(item.item_id);
                })
              }
            />
          ))}
        </ul>
      ) : data.enabled ? (
        <EmptyState art={false} title="No banks connected" body={`Plaid is in ${data.environment} mode.`} />
      ) : (
        <div className="bank-note">
          <IconInfo size={18} />
          <p className="bank-note-text">Bank sync is off. {data.reason}</p>
        </div>
      )}
    </Card>
  );
}
