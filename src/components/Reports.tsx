import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { TelemetryTrends } from "@/components/SessionTrends";
import { Loading, ListRows, Skeleton } from "@/components/Shimmer";
import { ReportTable, StateBadge } from "@/components/ReportsDashboard";
import { listReports, type Report, type ReportIssueState } from "@/lib/client";

/* App reports: what the OneOS app filed about a phone. Read-only and public;
 * the log bundles are admin-downloadable only, so no bundle link appears
 * here. issue_state is the reported -> fixed signal: completed means the
 * GitHub issue was closed as completed. The full dashboard is /reports
 * (src/components/ReportsDashboard.tsx). */

export function ReportState({ state, className }: { state: ReportIssueState; className?: string }) {
  return <StateBadge state={state} className={className} />;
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
  if (reports === null) {
    return (
      <Loading label="Loading recent reports" className="flex flex-col gap-3">
        <Skeleton className="h-5 w-24" /><ListRows rows={2} />
      </Loading>
    );
  }
  if (reports.length === 0) return null;
  return (
    <section aria-labelledby="reports-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="reports-heading" className="text-base font-semibold">
          OneOS app reports
        </h2>
        <Link
          to="/reports"
          search={{ device: deviceSlug, tab: "reports" }}
          className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          All reports
        </Link>
      </div>
      <TelemetryTrends reports={reports} />
      <ReportTable reports={reports} />
    </section>
  );
}
