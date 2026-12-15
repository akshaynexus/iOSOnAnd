// /reports (reports.index.tsx, so that /reports/$id is not nested under it):
// Overview, Performance and Reports share phone and runtime filters.
// Overview ranks each phone once. Performance expands each phone into
// runtime versions and can also compare releases and engines.
// Data: GET /api/telemetry/stats (public aggregates), GET /api/reports and
// GET /api/telemetry (summary). Read-only; the log bundles are admin-only and
// never linked here. Search params: tab, days, device, runtime, state, q, sort, offset.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RouteError, RoutePending } from "@/components/Page";
import { GroupFilters, type GroupSelection, OverviewCharts, Pager, PerformanceSection, ReportCards, ReportFiltersBar, ReportsKpis } from "@/components/ReportsDashboard";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { REPORTS_PAGE, loadReportsPage, loadTelemetryPage, loadTelemetryStats, parseReportFilters, type ReportFilters, type StatsDays } from "@/lib/client";
import { phoneGroupKey } from "@/lib/reportLabels";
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
    if (out.device) out.device = phoneGroupKey(out.device);
    if (s.tab === "reports" || s.tab === "performance") out.tab = s.tab;
    const d = Number(s.days);
    if (d === 7 || d === 90) out.days = d;
    return out;
  },
  loaderDeps: ({ search }) => ({
    days: search.days ?? 30,
    device: search.device,
    runtime: search.runtime,
    state: search.state,
    q: search.q,
    sort: search.sort,
    offset: search.offset,
  }),
  loader: async ({ deps }) => {
    const { days, ...filters } = deps;
    const [page, stats, telemetry] = await Promise.all([
      loadReportsPage({ data: filters }),
      loadTelemetryStats({ data: { days, device: deps.device, runtime: deps.runtime } }),
      loadTelemetryPage({ data: { device: deps.device, runtime: deps.runtime } }),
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
    for (const k of Object.keys(next)) if (next[k] === undefined || (k !== "runtime" && next[k] === "")) delete next[k];
    if (next.tab === "overview") delete next.tab;
    if (next.days === 30) delete next.days;
    void navigate({ to: "/reports", search: next as Search, resetScroll: false, replace: true });
  };
  const setGroup = (group: GroupSelection) => go({ ...group, offset: undefined });

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Reports and performance</h1>
          <GroupFilters stats={stats} value={search} onChange={setGroup} />
        </div>
        {stats ? <ReportsKpis stats={stats} /> : <p className="text-sm text-muted-foreground">Statistics are not available right now.</p>}
      </header>

      <Tabs value={tab} onValueChange={(v) => go({ tab: v as Tab })} className="gap-4">
        <TabsList aria-label="Reports views" className="w-full sm:w-fit">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="reports">Reports</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">{stats ? <OverviewCharts stats={stats} onDays={(days) => go({ days })} onGroup={setGroup} onCompare={() => go({ tab: "performance" })} /> : null}</TabsContent>

        <TabsContent value="reports" className="flex flex-col gap-3">
          <ReportFiltersBar value={search} totals={stats?.totals} onChange={(f) => go({ ...f, tab: "reports" })} />
          {page.reports.length ? (
            <ReportCards reports={page.reports} />
          ) : (
            <p className="rounded-[14px] border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No report matches these filters.</p>
          )}
          <Pager offset={page.offset} total={page.total} limit={REPORTS_PAGE} what="reports" onOffset={(o) => go({ offset: o || undefined })} />
        </TabsContent>

        <TabsContent value="performance">
          {stats ? <PerformanceSection stats={stats} summary={telemetry.summary} sessions={telemetry.sessions} onDays={(days) => go({ days })} onGroup={setGroup} /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
