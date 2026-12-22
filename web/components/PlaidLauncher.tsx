"use client";

import { useEffect } from "react";
import { usePlaidLink } from "react-plaid-link";
import { rememberLink, type LinkMetadata, type PendingLink } from "@/lib/plaid";

/** Opens Plaid Link. Mounted only while linking, because this is what loads Plaid's script from its own servers. */
export function PlaidLauncher({
  link,
  returnedTo,
  onSuccess,
  onExit,
}: {
  link: PendingLink;
  /** The full address the bank sent the browser back to. */
  returnedTo?: string;
  onSuccess: (publicToken: string, metadata: LinkMetadata) => void;
  onExit: (problem: string | null) => void;
}) {
  const { open, ready, error } = usePlaidLink({
    token: link.token,
    receivedRedirectUri: returnedTo,
    onSuccess: (token, metadata) => (token ? onSuccess(token, metadata) : onExit("Plaid did not finish the connection.")),
    onExit: (err) => onExit(err ? err.display_message || err.error_message : null),
  });
  useEffect(() => {
    if (!ready) return;
    rememberLink(link);
    open();
  }, [ready, open, link]);
  useEffect(() => {
    if (error) onExit("Plaid’s sign-in window could not load. Check your internet connection.");
  }, [error, onExit]);
  return null;
}
