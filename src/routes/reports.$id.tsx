// /reports/$id — one public app report (metadata + texts + GitHub issue link).
// Never links or exposes the private log bundle.
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/components/auth";
import { RouteError, RoutePending } from "@/components/Page";
import { ReportState } from "@/components/Reports";
import { TelemetryCard } from "@/components/ReportTelemetry";
import { loadReportPage, type ReportDetail } from "@/lib/client";
import { seo } from "@/lib/seo";
import { relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/reports/$id")({
  loader: ({ params }) => loadReportPage({ data: { id: params.id } }),
  head: ({ params }) =>
    seo({
      title: `Report #${params.id}: iOSOnAnd`,
      description: "Problem report filed from the OneOS app about OneiOS.",
      path: `/reports/${params.id}`,
    }),
  component: ReportDetailPage,
  errorComponent: RouteError,
  pendingComponent: RoutePending,
});

function ReportDetailPage() {
  const { report: initial } = Route.useLoaderData();
  const { user } = useAuth();
  const [adminReport, setAdminReport] = useState<ReportDetail | null>(null);
  useEffect(() => {
    if (!initial || !user?.is_admin) return;
    let live = true;
    fetch(`/api/reports/${initial.id}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: any) => {
        if (live && d?.report) setAdminReport(d.report as ReportDetail);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [initial?.id, user?.is_admin]);
  const report = adminReport ?? initial;
  if (!report) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Report not found</h1>
        <Link to="/reports" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          All reports
        </Link>
      </div>
    );
  }

  const redactionEntries = Object.entries(report.redactions);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Report #{report.id}</h1>
          <ReportState state={report.issue_state} />
          {report.issue_url ? (
            <a
              href={report.issue_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm underline underline-offset-4 hover:text-foreground"
            >
              {report.issue_number ? `Issue #${report.issue_number}` : "GitHub issue"}
            </a>
          ) : null}
          {user?.is_admin && report.has_bundle ? (
            <a
              href={`/api/reports/${report.id}/bundle`}
              className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
            >
              Download log bundle
            </a>
          ) : null}
          <time dateTime={report.created_at} className="text-xs text-muted-foreground" suppressHydrationWarning>
            {relativeTime(report.created_at)}
          </time>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {report.device_slug ? (
            <Link to="/device/$slug" params={{ slug: report.device_slug }} className="underline underline-offset-4 hover:text-foreground">
              {report.device_slug}
            </Link>
          ) : null}
          {report.device_model ? <span>{report.device_model}</span> : null}
          {report.app_version ? <span>App {report.app_version}</span> : null}
          {report.runtime_version ? <span>Runtime {report.runtime_version}</span> : null}
          <span>{report.has_bundle ? "Private log bundle stored" : "No log bundle attached"}</span>
        </div>
      </div>

      <TelemetryCard metrics={report.metrics} attested={report.attested} />

      <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
        <h2 className="text-base font-semibold">Broken</h2>
        <p className="whitespace-pre-wrap text-sm">{report.broken || "Not stated."}</p>
      </section>

      <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
        <h2 className="text-base font-semibold">Works</h2>
        <p className="whitespace-pre-wrap text-sm">{report.works || "Not stated."}</p>
      </section>

      {report.changed ? (
        <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
          <h2 className="text-base font-semibold">Changed</h2>
          <p className="whitespace-pre-wrap text-sm">{report.changed}</p>
        </section>
      ) : null}

      {report.settings.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
          <h2 className="text-base font-semibold">Settings</h2>
          <ul className="list-disc pl-5 font-mono text-xs">
            {report.settings.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {redactionEntries.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Redacted before upload: {redactionEntries.map(([k, n]) => `${k}: ${n}`).join(", ")}.
        </p>
      ) : null}

      <Link to="/reports" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        All reports
      </Link>
    </div>
  );
}
