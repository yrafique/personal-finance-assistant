"use client";

import { IconCopy, IconDownload, IconReport } from "@/components/Icons";
import { Markdown } from "@/components/Markdown";
import { MonthPicker } from "@/components/MonthPicker";
import { Page } from "@/components/Page";
import { useToast } from "@/components/Toast";
import { Card, EmptyState, InlineState, Money, PageHeader, Skeleton, SkeletonRows } from "@/components/ui";
import { EmptyArt, type EmptyArtKind } from "@/components/viz/EmptyArt";
import { ApiError } from "@/lib/api";
import { formatMonth } from "@/lib/format";
import { useReport, useSelectedMonth, useSummary } from "@/lib/hooks";
import "./report.css";

function stateArt(error: unknown): EmptyArtKind {
  return error instanceof ApiError && (error.kind === "unavailable" || error.kind === "not-ready") ? "chart" : "inbox";
}

export function ReportScreen() {
  const { month, months, setMonth, monthsError, monthsLoading, retryMonths } = useSelectedMonth({ preferComplete: true });
  const noMonths = !monthsError && !monthsLoading && !month;
  const report = useReport(month);
  const summary = useSummary(month).data;
  const toast = useToast();
  const md = report.data?.markdown ?? "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(md);
      toast({ message: "Report copied as Markdown" });
    } catch {
      toast({ message: "Couldn’t copy. Your browser blocked clipboard access.", tone: "error" });
    }
  };

  const download = () => {
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `personal-finance-report-${month}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Page>
      <PageHeader
        title="Monthly report"
        subtitle={
          month ? formatMonth(month) : "A written summary of each month"
        }
        actions={
          <>
            <button type="button" className="btn" onClick={copy} disabled={!md}>
              <IconCopy size={16} /> Copy
            </button>
            <button type="button" className="btn" onClick={download} disabled={!md}>
              <IconDownload size={16} /> Download
            </button>
            <MonthPicker month={month} months={months} onChange={setMonth} placeholder={monthsError || noMonths ? "No months" : "Loading…"} />
          </>
        }
      />
      {month && !monthsError && !report.error ? (
        <section className="card-hero report-hero" aria-label="Report summary">
          <div className="report-hero-top">
            <span className="report-hero-icon" aria-hidden="true">
              <IconReport size={22} />
            </span>
            <div>
              <p className="report-hero-eyebrow">Monthly report</p>
              <p className="report-hero-month">{formatMonth(month)}</p>
            </div>
          </div>
          {!report.data ? (
            <div className="report-stats" aria-hidden="true">
              <span className="report-stat is-loading" />
              <span className="report-stat is-loading" />
            </div>
          ) : summary ? (
            <dl className="report-stats">
              {[
                { label: "Brought in", cents: summary.income_cents },
                { label: "Spent", cents: summary.spend_cents },
                { label: "Net", cents: summary.net_cents },
              ].map((x) => (
                <div key={x.label} className="report-stat">
                  <dt>{x.label}</dt>
                  <dd>
                    <Money cents={x.cents} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
      ) : null}
      <Card className="report-card">
        {monthsError ? (
          <div className="report-state">
            <EmptyArt kind={stateArt(monthsError)} size={88} />
            <InlineState error={monthsError} what="Your months" onRetry={retryMonths} />
          </div>
        ) : noMonths ? (
          <EmptyState art="chart" title="Nothing to report yet" body="Import a statement, and each month gets a written summary here." />
        ) : report.error ? (
          <div className="report-state">
            <EmptyArt kind={stateArt(report.error)} size={88} />
            <InlineState error={report.error} what="The report" onRetry={() => report.mutate()} />
          </div>
        ) : !report.data ? (
          <div aria-busy="true" className="report-skeleton">
            <p className="card-subtitle" role="status" style={{ marginBottom: 14 }}>
              Writing your report…
            </p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="report-skeleton-section">
                <Skeleton height={28} width="38%" />
                <SkeletonRows rows={4} height={18} />
              </div>
            ))}
          </div>
        ) : !md.trim() ? (
          <EmptyState art="chart" title="Nothing to report" body="There’s no activity for this month yet." />
        ) : (
          <Markdown>{md}</Markdown>
        )}
      </Card>
    </Page>
  );
}
