"use client";

import type { ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { formatMoney, type MoneyOptions } from "@/lib/format";
import { IconAlert, IconInfo, IconPlug, IconRefresh } from "./Icons";
import { EmptyArt, type EmptyArtKind } from "./viz/EmptyArt";

// ------------------------------------------------------------------ money

interface MoneyProps extends MoneyOptions {
  cents: number;
  /** Tint positive amounts green (money in). Negative amounts keep the label colour. */
  tone?: "none" | "inflow";
  className?: string;
}

export function Money({ cents, tone = "none", className = "", ...opts }: MoneyProps) {
  const cls = ["money", tone === "inflow" && cents > 0 ? "is-inflow" : "", className].filter(Boolean).join(" ");
  return <span className={cls}>{formatMoney(cents, opts)}</span>;
}

// ------------------------------------------------------------------ layout

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <h1 className="t-large-title">{title}</h1>
        {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Card({
  title,
  subtitle,
  action,
  children,
  className = "",
  as: Tag = "section",
  id,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article";
  id?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <Tag className={`card ${className}`} aria-labelledby={title ? headingId : undefined} id={id}>
      {title || action ? (
        <div className="card-header">
          <div>
            {title ? (
              <h2 className="card-title" id={headingId}>
                {title}
              </h2>
            ) : null}
            {subtitle ? <p className="card-subtitle">{subtitle}</p> : null}
          </div>
          {action ? <div className="card-action">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  );
}

// ------------------------------------------------------------------ states

export function Skeleton({ height = 16, width = "100%", className = "" }: { height?: number; width?: number | string; className?: string }) {
  return <span className={`skeleton ${className}`} style={{ height, width }} aria-hidden="true" />;
}

export function SkeletonRows({ rows = 5, height = 44 }: { rows?: number; height?: number }) {
  return (
    <div className="skeleton-rows" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={height} />
      ))}
    </div>
  );
}

function describeError(err: unknown, what: string): { title: string; body: string; icon: ReactNode } {
  if (err instanceof ApiError) {
    switch (err.kind) {
      case "not-ready":
        return {
          title: `${what} isn’t ready yet`,
          body: err.detail ?? "This part is still being set up. Everything else keeps working.",
          icon: <IconInfo size={22} />,
        };
      case "unavailable":
        return {
          title: `${what} is unavailable right now`,
          body:
            err.detail ??
            "This feature needs a service that isn’t configured, such as an API key. Everything else keeps working.",
          icon: <IconInfo size={22} />,
        };
      case "offline":
        return {
          title: "Can’t reach the engine",
          body: "The engine on this computer isn’t responding. Start it, then try again.",
          icon: <IconPlug size={22} />,
        };
      case "not-found":
        return { title: `${what} wasn’t found`, body: err.detail ?? "It may have been removed.", icon: <IconInfo size={22} /> };
      default:
        return {
          title: `${what} couldn’t load`,
          body: err.detail ?? `The service answered with an error (${err.status}).`,
          icon: <IconAlert size={22} />,
        };
    }
  }
  return { title: `${what} couldn’t load`, body: "Something went wrong while loading.", icon: <IconAlert size={22} /> };
}

/** A calm, inline replacement for content that could not load. Never a crash. */
export function InlineState({
  error,
  what = "This",
  onRetry,
  compact = false,
}: {
  error: unknown;
  what?: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const { title, body, icon } = describeError(error, what);
  const retryable = !(error instanceof ApiError) || error.kind === "offline" || error.kind === "error";
  return (
    <div className={`inline-state ${compact ? "is-compact" : ""}`} role="status">
      <span className="inline-state-icon">{icon}</span>
      <div className="inline-state-text">
        <p className="inline-state-title">{title}</p>
        <p className="inline-state-body">{body}</p>
      </div>
      {onRetry && retryable ? (
        <button type="button" className="btn btn-plain" onClick={onRetry}>
          <IconRefresh size={16} /> Try again
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
  art = "inbox",
}: {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  /** Illustration; false for none (e.g. inside a small card). */
  art?: EmptyArtKind | false;
}) {
  return (
    <div className="empty-state">
      {art ? <EmptyArt kind={art} size={72} /> : null}
      <p className="empty-title">{title}</p>
      {body ? <p className="empty-body">{body}</p> : null}
      {action}
    </div>
  );
}

// ------------------------------------------------------------------ bits

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "warning" | "critical" | "positive" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="sr-only">{children}</span>;
}
