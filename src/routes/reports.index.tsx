// /reports (reports.index.tsx, so that /reports/$id is not nested under it):
// Overview, Performance and Reports share phone and runtime filters.
// Overview ranks each phone once. Performance expands each phone into
// runtime versions and can also compare releases and engines.
// Data: GET /api/telemetry/stats (public aggregates), GET /api/reports and
// GET /api/telemetry (summary). Bundle links and private session details are admin-only.
import { lazy, Suspense } from "react";
import { Activity, FileText, Gauge, LayoutDashboard } from "lucide-react";
import { useAuth } from "@/components/auth";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RouteError, RoutePending } from "@/components/Page";
import { GroupFilters, type GroupSelection, OverviewCharts, Pager, PerformanceSection, ReportTable, ReportFiltersBar, ReportsKpis } from "@/components/ReportsDashboard";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { REPORTS_PAGE, loadReportsPage, loadTelemetryPage, loadTelemetryStats, parseReportFilters, type ReportFilters, type StatsDays } from "@/lib/client";
import { phoneGroupKey } from "@/lib/reportLabels";
import { seo } from "@/lib/seo";
import { cn } from "@/lib/utils";

const AdminSessions = lazy(() => import("@/components/AdminSessions"));
type Tab = "overview" | "reports" | "performance" | "sessions";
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
    if (s.tab === "reports" || s.tab === "performance" || s.tab === "sessions") out.tab = s.tab;
    const d = Number(s.days);
    if (d === 30 || d === 90) out.days = d;
    return out;
  },
  loaderDeps: ({ search }) => ({
    days: search.days ?? 7,
    device: search.device,
    runtime: search.runtime,
    state: search.state,
    bundle: search.bundle,
    attested: search.attested,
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
  const { isAdmin } = useAuth();
  const tab: Tab = search.tab === "sessions" && !isAdmin ? "overview" : search.tab ?? "overview";
  const go = (patch: Partial<Search>) => {
    const next: Record<string, unknown> = { ...search, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined || (k !== "runtime" && next[k] === "")) delete next[k];
    if (next.tab === "overview") delete next.tab;
    if (next.days === 7) delete next.days;
    void navigate({ to: "/reports", search: next as Search, resetScroll: false, replace: true });
  };
  const setGroup = (group: GroupSelection) => go({ ...group, offset: undefined });

  const navItems: Array<{ value: Tab; label: string; icon: typeof LayoutDashboard }> = [
    { value: "overview", label: "Overview", icon: LayoutDashboard },
    { value: "performance", label: "Performance", icon: Gauge },
    { value: "reports", label: "Reports", icon: FileText },
    ...(isAdmin ? [{ value: "sessions" as Tab, label: "Sessions", icon: Activity }] : []),
  ];

  return (
    <Tabs value={tab} onValueChange={(v) => go({ tab: v as Tab })} className="flex min-w-0 flex-col gap-4 pb-20 sm:pb-0">
      <div className="flex flex-col gap-3 border-b pb-3 lg:flex-row lg:items-center lg:justify-between lg:pb-0">
        <div className="flex items-center gap-6">
          <h1 className="text-lg font-semibold tracking-tight lg:pb-3">Reports</h1>
          <nav aria-label="Reports views" className="hidden items-center gap-1 sm:flex">
            {navItems.map((item) => {
              const active = tab === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => go({ tab: item.value })}
                  className={cn(
                    "relative px-3 pb-3 pt-1 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                  {active && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-foreground" />}
                </button>
              );
            })}
          </nav>
        </div>
        <div className="lg:pb-2.5">
          <GroupFilters stats={stats} value={search} onChange={setGroup} />
        </div>
      </div>
      {!stats && <p className="text-sm text-muted-foreground">Statistics are not available right now.</p>}

      {isAdmin && tab === "sessions" && (
        <TabsContent value="sessions">
          <Suspense fallback={<p role="status">Loading sessions…</p>}>
            <AdminSessions key={JSON.stringify([search.device, search.runtime])} device={search.device} runtime={search.runtime} />
          </Suspense>
        </TabsContent>
      )}
      <TabsContent value="overview">
        {stats && <div className="flex min-w-0 flex-col gap-4">
          <ReportsKpis stats={stats} />
          <OverviewCharts stats={stats} onDays={(days) => go({ days })} onGroup={setGroup} onCompare={() => go({ tab: "performance" })} />
        </div>}
      </TabsContent>

      <TabsContent value="reports" className="flex flex-col gap-3">
        <ReportFiltersBar admin={isAdmin} value={search} totals={stats?.totals} onChange={(f) => go({ ...f, tab: "reports" })} />
        {page.reports.length ? (
          <ReportTable admin={isAdmin} reports={page.reports} />
        ) : (
          <p className="rounded-[14px] border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">No report matches these filters.</p>
        )}
        <Pager offset={page.offset} total={page.total} limit={REPORTS_PAGE} what="reports" onOffset={(o) => go({ offset: o || undefined })} />
      </TabsContent>

      <TabsContent value="performance">
        {stats ? <PerformanceSection stats={stats} summary={telemetry.summary} sessions={telemetry.sessions} onDays={(days) => go({ days })} onGroup={setGroup} /> : null}
      </TabsContent>

      <nav
        aria-label="Reports navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 backdrop-blur-md sm:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className={cn("grid h-14", navItems.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
          {navItems.map(({ value, label, icon: Icon }) => {
            const active = tab === value;
            return (
              <button
                key={value}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => go({ tab: value })}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && <span aria-hidden className="absolute top-0 inset-x-5 h-0.5 rounded-full bg-foreground" />}
                <Icon className="size-4" aria-hidden />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </Tabs>
  );
}
