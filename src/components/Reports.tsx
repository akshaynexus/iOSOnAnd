import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { TelemetryPills, TelemetryTrends } from "@/components/ReportTelemetry";
import { listReports, type Report, type ReportIssueState } from "@/lib/client";
import { relativeTime } from "@/lib/utils";

/* App reports: what the OneOS app filed about a phone. Read-only and public;
 * the log bundles are admin-downloadable only, so no bundle link appears
 * anywhere. issue_state is the reported -> fixed signal: completed means the
 * GitHub issue was closed as completed. */

const STATE_TEXT: Record<ReportIssueState, string> = {
  open: "Reported",
  completed: "Fixed",
  closed: "Closed",
  unknown: "Pending",
};

const STATE_CLASS: Record<ReportIssueState, string> = {
  open: "text-progress-fg",
  completed: "text-works-fg",
  closed: "text-muted-foreground",
  unknown: "text-muted-foreground",
};

export function ReportState({ state, className }: { state: ReportIssueState; className?: string }) {
  return <span className={`text-sm font-medium ${STATE_CLASS[state] ?? STATE_CLASS.unknown} ${className ?? ""}`}>{STATE_TEXT[state] ?? STATE_TEXT.unknown}</span>;
}

function reportTitle(r: Report): string {
  return r.broken_excerpt || r.device_model || `Report #${r.id}`;
}

export function ReportItem({ report }: { report: Report }) {
  const issue = report.issue_url ? (
    <a
      href={report.issue_url}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-4 hover:text-foreground"
      title={report.issue_number ? `Issue #${report.issue_number}` : undefined}
    >
      {report.issue_number ? `Issue #${report.issue_number}` : "Issue"}
    </a>
  ) : null;
  return (
    <li className="flex flex-col gap-0.5 py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        {report.device_slug ? (
          <Link to="/device/$slug" params={{ slug: report.device_slug }} className="shrink-0 underline underline-offset-4 hover:text-foreground">
            {report.device_slug}
          </Link>
        ) : (
          <span className="shrink-0 text-muted-foreground">{report.device_model || "report"}</span>
        )}
        <Link
          to="/reports/$id"
          params={{ id: String(report.id) }}
          className="min-w-0 flex-1 truncate underline-offset-4 hover:underline"
        >
          {reportTitle(report)}
        </Link>
        <ReportState state={report.issue_state} />
        <TelemetryPills metrics={report.metrics} attested={report.attested} />
        {issue ? <span className="text-sm text-muted-foreground">{issue}</span> : null}
        <time dateTime={report.created_at} className="shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>
          {relativeTime(report.created_at)}
        </time>
      </div>
    </li>
  );
}

/** The phone page's section: the phone's newest reports (nothing when none). */
export function RecentReports({ deviceSlug }: { deviceSlug: string }) {
  const [reports, setReports] = useState<Report[] | null>(null);
  useEffect(() => {
    let live = true;
    listReports({ device: deviceSlug, limit: 5 })
      .then((r) => live && setReports(r.reports))
      .catch(() => live && setReports([]));
    return () => {
      live = false;
    };
  }, [deviceSlug]);
  if (reports === null || reports.length === 0) return null;
  return (
    <section aria-labelledby="reports-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="reports-heading" className="text-base font-semibold">
          Reports
        </h2>
        <Link to="/reports" search={{ device: deviceSlug }} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          All reports
        </Link>
      </div>
      <TelemetryTrends reports={reports} />
      <ul className="divide-y rounded-lg border px-4">
        {reports.map((r) => (
          <ReportItem key={r.id} report={r} />
        ))}
      </ul>
    </section>
  );
}
