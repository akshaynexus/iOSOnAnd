// /reports (reports.index.tsx, so that /reports/$id is not nested under it):
// the OneOS app's reports and opt-in session telemetry as a dashboard. A
// header with KPI tiles (installs, sessions, average FPS, open
// and fixed reports, release downloads), then three tabs:
//   Overview     sessions, new installs and reports (by state) per day,
//                installs per phone, downloads per release
//   Reports      the filterable, paged report list (phone, state, search,
//                sort); each card shows its state, telemetry pills and issue
//   Performance  FPS and faults per phone, FPS per runtime, version adoption,
//                the per-phone table and the per-(phone, runtime) summary
// Data: GET /api/telemetry/stats (public aggregates), GET /api/reports and
// GET /api/telemetry (summary). Read-only; the log bundles are admin-only and
// never linked here. Search params: tab, days, device, state, q, sort, offset.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RouteError, RoutePending } from "@/components/Page";
import { DaysTabs, OverviewCharts, Pager, PerformanceSection, ReportCards, ReportFiltersBar, ReportsKpis } from "@/components/ReportsDashboard";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { REPORTS_PAGE, loadReportsPage, loadTelemetryPage, loadTelemetryStats, parseReportFilters, type ReportFilters, type StatsDays } from "@/lib/client";
import { seo } from "@/lib/seo";

type Tab = "overview" | "reports" | "performance";
interface Search extends ReportFilters {
  tab?: Tab;
  days?: StatsDays;
}

export const Route = createFileRoute("/reports/")({
  validateSearch: (s: Record<string, unknown>): Search => {
    const f = parseReportFilters(s);
    const out: Search = {};
    for (const [k, v] of Object.entries(f)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
    if (s.tab === "reports" || s.tab === "performance") out.tab = s.tab;
    const d = Number(s.days);
    if (d === 7 || d === 90) out.days = d;
    return out;
  },
  loaderDeps: ({ search }) => ({
    days: search.days ?? 30,
    device: search.device,
    state: search.state,
    q: search.q,
    sort: search.sort,
    offset: search.offset,
  }),
  loader: async ({ deps }) => {
    const { days, ...filters } = deps;
    const [page, stats, telemetry] = await Promise.all([
      loadReportsPage({ data: filters }),
      loadTelemetryStats({ data: { days, device: deps.device } }),
      loadTelemetryPage({ data: { device: deps.device } }),
    ]);
    return { page, stats, telemetry };
  },
  head: () =>
    seo({
      title: "Reports: iOSOnAnd",
      description: "OneiOS reports and opt-in performance telemetry from the OneOS app: installs, FPS and faults per phone, what is fixed, and release downloads.",
      path: "/reports",
    }),
  component: ReportsPage,
  errorComponent: RouteError,
  pendingComponent: RoutePending,
});

function ReportsPage() {
  const { page, stats, telemetry } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const tab: Tab = search.tab ?? "overview";
  const go = (patch: Partial<Search>) => {
    const next: Record<string, unknown> = { ...search, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === "") delete next[k];
    if (next.tab === "overview") delete next.tab;
    if (next.days === 30) delete next.days;
    void navigate({ to: "/reports", search: next as Search, resetScroll: false, replace: true });
  };
  const phones = stats?.phones.map((p) => ({ key: p.key, label: p.label })) ?? [];
  const phoneLabel = search.device ? (stats?.phones.find((p) => p.key === search.device)?.label ?? search.device) : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
            <p className="text-sm text-muted-foreground">
              What the OneOS app reports about OneiOS{phoneLabel ? ` on ${phoneLabel}` : ""}: problem reports with their GitHub issues, and opt-in
              performance telemetry.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Phone"
              className="h-9 max-w-[14rem] min-w-0 rounded-full border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
              value={search.device ?? ""}
              onChange={(e) => go({ device: e.target.value || undefined, offset: undefined })}
            >
              <option value="">All phones</option>
              {phones.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
              {search.device && !phones.some((p) => p.key === search.device) ? <option value={search.device}>{search.device}</option> : null}
            </select>
            <DaysTabs days={search.days ?? 30} onChange={(d) => go({ days: d })} />
          </div>
        </div>
        {stats ? <ReportsKpis stats={stats} /> : <p className="text-sm text-muted-foreground">Statistics are not available right now.</p>}
      </header>

      <Tabs value={tab} onValueChange={(v) => go({ tab: v as Tab })} className="gap-4">
        <TabsList aria-label="Reports views" className="w-full sm:w-fit">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="reports">
            Reports <span className="text-xs text-muted-foreground tabular-nums">{page.total}</span>
          </TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">{stats ? <OverviewCharts stats={stats} /> : null}</TabsContent>

        <TabsContent value="reports" className="flex flex-col gap-3">
          <ReportFiltersBar value={search} phones={phones} onChange={(f) => go({ ...f, tab: "reports" })} />
          {page.reports.length ? (
            <ReportCards reports={page.reports} />
          ) : (
            <p className="rounded-[14px] border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No report matches these filters.</p>
          )}
          <Pager offset={page.offset} total={page.total} limit={REPORTS_PAGE} what="reports" onOffset={(o) => go({ offset: o || undefined })} />
          <p className="text-xs text-muted-foreground">
            Reported: the GitHub issue is open. Fixed: it was closed as completed. Log bundles are private and only admins can download them.
          </p>
        </TabsContent>

        <TabsContent value="performance">
          {stats ? <PerformanceSection stats={stats} summary={telemetry.summary} onPhone={(k) => go({ device: k, offset: undefined })} /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
