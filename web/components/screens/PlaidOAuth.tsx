"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Page } from "@/components/Page";
import { PlaidLauncher } from "@/components/PlaidLauncher";
import { useToast } from "@/components/Toast";
import { Card, PageHeader } from "@/components/ui";
import { finishLink, forgetLink, pendingLink, refreshAll, type LinkMetadata, type PendingLink } from "@/lib/plaid";

/** Where a bank's own sign-in page sends the browser back to. Reopens Link to finish. */
export function PlaidOAuthScreen() {
  const router = useRouter();
  const toast = useToast();
  const saved = useSyncExternalStore(() => () => {}, pendingLink, () => "");
  const [done, setDone] = useState(false);
  const link = useMemo(() => (saved ? (JSON.parse(saved) as PendingLink) : null), [saved]);

  const leave = (message: string | null, tone?: "error") => {
    forgetLink();
    if (message) toast({ message, tone });
    void refreshAll();
    router.replace("/accounts#connected-banks");
  };
  const finish = (publicToken: string, metadata: LinkMetadata) => {
    setDone(true);
    finishLink(publicToken, metadata, link!.itemId).then(leave, (err: Error) => leave(err.message, "error"));
  };

  return (
    <Page>
      <PageHeader title="Finishing bank connection" subtitle="Picking up where your bank left off" />
      <Card>
        <p className="secondary" role="status">
          {saved === null
            ? "This page only continues a sign-in that started here. Open Accounts and choose Connect a bank."
            : "Connecting your bank and running its first sync…"}
        </p>
      </Card>
      {link && !done ? (
        <PlaidLauncher link={link} returnedTo={window.location.href} onSuccess={finish} onExit={(p) => leave(p, "error")} />
      ) : null}
    </Page>
  );
}
