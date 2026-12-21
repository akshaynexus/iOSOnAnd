// /reports/$id — one public app report: a header card (state, attestation,
// issue link, phone and versions), the session telemetry charts, then the
// broken / works / changed texts. Admins also see the settings and a bundle
// download (the page refetches the report with the admin session); the public
// page never links or exposes the private log bundle.
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/components/auth";
import { RouteError } from "@/components/Page";
import { ReportDetailSkeleton } from "@/components/RouteSkeletons";
import { ArrowLeft, Download, ExternalLink } from "lucide-react";
import { StateBadge } from "@/components/ReportsDashboard";
import { TelemetryCard } from "@/components/ReportTelemetry";
import {
  listAdminDeviceProfiles,
  loadReportPage,
  type AdminDeviceProfileSummary,
  type ReportDetail,
} from "@/lib/client";
import { modelLabel, phoneReportLabel, runtimeEngineLabel, runtimeLabel } from "@/lib/reportLabels";
import { seo } from "@/lib/seo";
import { formatDate, relativeTime } from "@/lib/utils";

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
  pendingComponent: ReportDetailSkeleton,
});

function ReportDetailPage() {
  const { report: initial } = Route.useLoaderData();
  const { user } = useAuth();
  const [adminReport, setAdminReport] = useState<ReportDetail | null>(null);
  const [linkedProfiles, setLinkedProfiles] = useState<AdminDeviceProfileSummary[]>([]);
  useEffect(() => {
    if (!initial || !user?.is_admin) return;
    let live = true;
    fetch(`/api/reports/${initial.id}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: any) => {
        if (live && d?.report) setAdminReport(d.report as ReportDetail);
      })
      .catch(() => {});
    listAdminDeviceProfiles({ report_id: initial.id, limit: 10 })
      .then((res) => {
        if (live) setLinkedProfiles(res.profiles);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [initial?.id, user?.is_admin]);
  const report = user?.is_admin && adminReport?.id === initial?.id ? adminReport : initial;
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
  const meta: Array<{ label: string; value: React.ReactNode }> = [
    {
      label: "Phone",
      value: report.device_slug ? (
        <Link to="/device/$slug" params={{ slug: report.device_slug }} className="underline-offset-4 hover:underline">
          {phoneReportLabel(report)}
        </Link>
      ) : (
        phoneReportLabel(report)
      ),
    },
    { label: "Model", value: modelLabel(report.device_model) || "–" },
    { label: "App", value: <span className="font-mono">{report.app_version || "–"}</span> },
    { label: "Runtime", value: <span className="font-mono">{runtimeLabel(report.runtime_version)}</span> },
    ...(report.metrics?.runtime_engine ? [{ label: "Engine", value: runtimeEngineLabel(report.metrics.runtime_engine) }] : []),
    {
      label: "Filed",
      value: (
        <time dateTime={report.created_at} title={formatDate(report.created_at)} suppressHydrationWarning>
          {relativeTime(report.created_at)}
        </time>
      ),
    },
    { label: "Log bundle", value: report.has_bundle ? "Stored privately" : "None" },
  ];
  const text = (title: string, body: string, empty = "Not stated.") => (
    <section className="flex min-w-0 flex-col gap-2 rounded-[14px] border bg-card p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className={body ? "text-sm break-words whitespace-pre-wrap" : "text-sm text-muted-foreground"}>{body || empty}</p>
    </section>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <Link to="/reports" search={{ tab: "reports" }} className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">
          <ArrowLeft aria-hidden className="size-4" />
          Reports
        </Link>
      </nav>

      <header className="flex flex-col gap-4 rounded-[14px] border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Report #{report.id}</h1>
              <StateBadge state={report.issue_state} />
              {report.attested ? (
                <span className="inline-flex h-6 items-center rounded-full border border-works/40 bg-works-soft px-2.5 text-xs font-medium text-works-fg">Attested</span>
              ) : null}
            </div>
            {report.broken_excerpt ? <p className="text-sm break-words text-muted-foreground">{report.broken_excerpt}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {report.issue_url ? (
              <a
                href={report.issue_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted"
              >
                {report.issue_number ? `Issue #${report.issue_number}` : "GitHub issue"}
                <ExternalLink aria-hidden className="size-3.5" />
              </a>
            ) : null}
            {user?.is_admin && report.has_bundle ? (
              <a href={`/api/reports/${report.id}/bundle`} className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted">
                <Download aria-hidden className="size-3.5" />
                Download log bundle
              </a>
            ) : null}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {meta.map((m) => (
            <div key={m.label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">{m.label}</dt>
              <dd className="[overflow-wrap:anywhere]">{m.value}</dd>
            </div>
          ))}
        </dl>
        {(report.device_model.includes(" · Android ") || report.runtime_version.includes(" / iOS ")) && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Build details</summary>
            <div className="mt-2 space-y-1 font-mono text-xs [overflow-wrap:anywhere]">
              <p>{report.device_model}</p>
              <p>{report.runtime_version}</p>
            </div>
          </details>
        )}
      </header>

      <TelemetryCard metrics={report.metrics} attested={report.attested} />

      <div className="grid gap-4 md:grid-cols-2">
        {text("What is broken", report.broken)}
        {text("What works", report.works)}
      </div>
      {report.changed ? text("What changed", report.changed) : null}

      {report.settings.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-[14px] border bg-card p-4">
          <h2 className="text-sm font-semibold">
            Settings <span className="text-xs font-normal text-muted-foreground">(admin only)</span>
          </h2>
          <ul className="flex flex-wrap gap-1.5">
            {report.settings.map((s) => (
              <li key={s} className="rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-xs break-all">
                {s}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {user?.is_admin && linkedProfiles.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-[14px] border bg-card p-4">
          <h2 className="text-sm font-semibold">
            Private profile &amp; session info <span className="text-xs font-normal text-muted-foreground">(admin only)</span>
          </h2>
          <ul className="divide-y">
            {linkedProfiles.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/admin/profiles/$id"
                    params={{ id: String(p.id) }}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    Profile #{p.id}
                  </Link>
                  <span
                    className={
                      p.boot_verified
                        ? "rounded-full border border-works/40 bg-works-soft px-2 py-0.5 text-xs font-medium text-works-fg"
                        : "rounded-full border border-broken/40 bg-broken-soft px-2 py-0.5 text-xs font-medium text-broken-fg"
                    }
                  >
                    {p.boot_verified ? "Boot verified" : "Unverified"}
                  </span>
                  {p.matched_base ? <span className="font-mono text-xs text-muted-foreground">base: {p.matched_base}</span> : null}
                  {p.form_factor ? <span className="text-xs text-muted-foreground">{p.form_factor}</span> : null}
                  {p.soc ? <span className="font-mono text-xs text-muted-foreground">{p.soc}</span> : null}
                  {p.warnings_count > 0 ? (
                    <span className="text-xs text-in-progress-fg">
                      {p.warnings_count} {p.warnings_count === 1 ? "warning" : "warnings"}
                    </span>
                  ) : null}
                </div>
                <Link
                  to="/admin/profiles/$id"
                  params={{ id: String(p.id) }}
                  className="inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
                >
                  Inspect profile
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {redactionEntries.length > 0 ? (
        <p className="text-xs text-muted-foreground">Redacted on the phone before upload: {redactionEntries.map(([k, n]) => `${k}: ${n}`).join(", ")}.</p>
      ) : null}
    </div>
  );
}
