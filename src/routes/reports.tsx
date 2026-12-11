// /reports — the app reports: what the OneOS app filed about OneiOS, newest
// first, filterable by phone. Each row links to its GitHub issue and shows
// the state: Reported (open) -> Fixed (the issue was closed as completed).
// Below them, the opt-in performance telemetry: per (phone, runtime) aggregates
// and trends of the sessions the app shared. Read-only; the log bundles are admin-downloadable only and are never
// linked here.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { RouteError, RoutePending } from "@/components/Page";
import { ReportItem } from "@/components/Reports";
import { SessionTelemetry, TelemetryTrends } from "@/components/ReportTelemetry";
import { loadReportsPage, loadTelemetryPage } from "@/lib/client";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/reports")({
  validateSearch: (s: Record<string, unknown>): { device?: string } => ({
    device: typeof s.device === "string" && s.device ? s.device : undefined,
  }),
  loaderDeps: ({ search }) => ({ device: search.device }),
  loader: async ({ deps }) => {
    const [page, telemetry] = await Promise.all([
      loadReportsPage({ data: { device: deps.device } }),
      loadTelemetryPage({ data: { device: deps.device } }),
    ]);
    return { ...page, telemetry };
  },
  head: () =>
    seo({
      title: "Reports: iOSOnAnd",
      description: "Problem reports the OneOS app filed about OneiOS, with their GitHub issues and what is fixed.",
      path: "/reports",
    }),
  component: ReportsPage,
  errorComponent: RouteError,
  pendingComponent: RoutePending,
});

function ReportsPage() {
  const { reports, total, device, telemetry } = Route.useLoaderData();
  const navigate = useNavigate();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="text-muted-foreground">
          {total} report{total === 1 ? "" : "s"} the OneOS app filed{device ? ` for ${device}` : ""}.
        </p>
      </div>
      <form
        className="flex max-w-md items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget).get("device");
          const d = typeof v === "string" && v.trim() ? v.trim() : undefined;
          void navigate({ to: "/reports", search: d ? { device: d } : {}, resetScroll: false });
        }}
      >
        <input
          name="device"
          defaultValue={device ?? ""}
          placeholder="Filter by phone slug, e.g. s24-ultra"
          aria-label="Filter by phone"
          className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
        <button type="submit" className="h-9 shrink-0 rounded-md border px-3 text-sm hover:bg-muted">
          Filter
        </button>
      </form>
      {reports.length ? (
        <>
          <TelemetryTrends reports={reports} />
          <ul className="divide-y rounded-lg border bg-card px-4">
            {reports.map((r) => (
              <ReportItem key={r.id} report={r} />
            ))}
          </ul>
        </>
      ) : (
        <p className="text-muted-foreground">No reports{device ? ` for ${device}` : " yet"}.</p>
      )}
      <SessionTelemetry sessions={telemetry.sessions} summary={telemetry.summary} total={telemetry.total} />
      {device ? (
        <Link to="/reports" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          All phones
        </Link>
      ) : null}
    </div>
  );
}
