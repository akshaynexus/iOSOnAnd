// The reports dashboards shared by /reports (public) and the admin reports
// panel: KPI tiles, the Overview charts (sessions, new installs, reports per
// day, installs per phone, downloads per release), the Performance charts and
// tables (FPS and faults per phone and per runtime, version adoption, the
// per-(phone, runtime) summary), the report filters, the report cards (public)
// and the sortable report table (admin), and the pager. Data comes from
// GET /api/telemetry/stats, GET /api/telemetry and GET /api/reports; nothing
// here exposes a device fingerprint, a bundle key or settings (the admin-only
// fields only arrive in an admin's responses).
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Download, ExternalLink, Search } from "lucide-react";
import { BarChart, ChartCard, DailyColumns, DataTable, KpiGrid, TD, TDN, TH, VIZ, nf, type BarRow, type Kpi, type Series } from "@/components/charts";
import { TelemetryPills, TelemetryTrends } from "@/components/ReportTelemetry";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PhoneStats, Report, ReportFilters, ReportIssueState, ReportSort, StatsDays, TelemetrySession, TelemetryStats, TelemetrySummary } from "@/lib/client";
import { phoneReportLabel, runtimeEngineLabel } from "@/lib/reportLabels";
import { THERMAL_MIN_DEVICES, THERMAL_SENSORS, type ThermalSensor } from "@/lib/thermalPeaks";
import { cn, formatDate, relativeTime } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Report state                                                        */
/* ------------------------------------------------------------------ */

export const STATE_TEXT: Record<ReportIssueState, string> = { open: "Reported", completed: "Fixed", closed: "Closed", unknown: "Pending" };

const STATE_BADGE: Record<ReportIssueState, string> = {
  open: "border-progress/40 bg-progress-soft text-progress-fg",
  completed: "border-works/40 bg-works-soft text-works-fg",
  closed: "border-border bg-muted text-muted-foreground",
  unknown: "border-dashed border-border text-muted-foreground",
};
const STATE_DOT: Record<ReportIssueState, string> = { open: "bg-progress", completed: "bg-works", closed: "bg-muted-foreground", unknown: "bg-muted-foreground/50" };

export function StateBadge({ state, className }: { state: ReportIssueState; className?: string }) {
  const s = STATE_TEXT[state] ? state : "unknown";
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap", STATE_BADGE[s], className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", STATE_DOT[s])} />
      {STATE_TEXT[s]}
    </span>
  );
}

/** The report-state series of the per-day chart (status tokens, never the categorical slots). */
const STATE_SERIES: Series[] = [
  { key: "reports_open", label: "Reported", color: "var(--progress)" },
  { key: "reports_fixed", label: "Fixed", color: "var(--works)" },
  { key: "reports_closed", label: "Closed", color: "var(--muted-foreground)" },
  { key: "reports_pending", label: "Pending", color: "color-mix(in oklab, var(--muted-foreground) 45%, transparent)" },
];

/* ------------------------------------------------------------------ */
/* KPIs and range                                                      */
/* ------------------------------------------------------------------ */

export function ReportsKpis({ stats }: { stats: TelemetryStats }) {
  const t = stats.totals;
  const items: Kpi[] = [
    { label: "Installs", value: t.installs, hint: `${nf.format(t.phones)} phone${t.phones === 1 ? "" : "s"}` },
    { label: "Sessions", value: t.sessions, hint: "opt-in telemetry" },
    { label: "Average FPS", value: t.fps_avg, text: t.fps_avg == null ? "–" : String(t.fps_avg), hint: "across sessions" },
    { label: "Open reports", value: t.reports_open, hint: `${nf.format(t.reports)} filed` },
    { label: "Fixed", value: t.reports_fixed, hint: t.reports ? `${Math.round((t.reports_fixed / t.reports) * 100)}% of reports` : "no reports yet" },
    { label: "Downloads", value: stats.downloads.releases.length ? t.downloads : null, hint: stats.downloads.releases.length ? `${nf.format(stats.downloads.apk)} APK` : "not available" },
  ];
  return <KpiGrid items={items} />;
}

export function DaysTabs({ days, onChange }: { days: StatsDays; onChange: (d: StatsDays) => void }) {
  return (
    <Tabs value={String(days)} onValueChange={(v) => onChange(Number(v) as StatsDays)}>
      <TabsList aria-label="Range">
        {([7, 30, 90] as const).map((d) => (
          <TabsTrigger key={d} value={String(d)}>
            {d} days
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/* ------------------------------------------------------------------ */
/* Overview charts                                                     */
/* ------------------------------------------------------------------ */

function PhoneName({ p }: { p: Pick<PhoneStats, "device_slug" | "label"> }) {
  return p.device_slug ? (
    <Link to="/device/$slug" params={{ slug: p.device_slug }} className="hover:underline">
      {p.label}
    </Link>
  ) : (
    <span>{p.label}</span>
  );
}

const ONE: Series[] = [{ key: "v", label: "", color: VIZ[0] }];

export function OverviewCharts({ stats }: { stats: TelemetryStats }) {
  const sum = (k: "sessions" | "new_installs") => stats.daily.reduce((s, d) => s + d[k], 0);
  const reportsInRange = stats.daily.reduce((s, d) => s + d.reports_open + d.reports_fixed + d.reports_closed + d.reports_pending, 0);
  const installRows: BarRow[] = stats.phones
    .filter((p) => p.installs > 0)
    .slice(0, 10)
    .map((p) => ({
      key: p.key,
      label: <PhoneName p={p} />,
      text: p.label,
      values: { v: p.installs },
      detail: `${nf.format(p.sessions)} session${p.sessions === 1 ? "" : "s"} · ${nf.format(p.reports)} report${p.reports === 1 ? "" : "s"}`,
    }));
  const dl = stats.downloads;
  const dlSeries: Series[] = [
    { key: "apk", label: "OneOS app (APK)", color: VIZ[0] },
    { key: "runtime", label: "Runtime package", color: VIZ[1] },
    { key: "tool", label: "oneios-tool", color: VIZ[2] },
  ];
  const dlRows: BarRow[] = dl.releases
    .filter((r) => r.apk + r.runtime + r.tool > 0)
    .slice(0, 10)
    .map((r) => ({
      key: r.tag,
      label: r.url ? (
        <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-mono text-xs hover:underline">
          {r.tag}
        </a>
      ) : (
        <span className="font-mono text-xs">{r.tag}</span>
      ),
      text: r.tag,
      values: { apk: r.apk, runtime: r.runtime, tool: r.tool },
      detail: r.published_at ? `Published ${formatDate(r.published_at.slice(0, 10))}` : undefined,
    }));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard title="Sessions per day" aside={`${nf.format(sum("sessions"))} sessions`}>
        <DailyColumns series={[{ key: "sessions", label: "Sessions", color: VIZ[0] }]} days={stats.daily} value={(d) => d.sessions} unit="sessions" caption="Sessions per day" />
      </ChartCard>
      <ChartCard title="New installs per day" aside={`${nf.format(sum("new_installs"))} new devices`}>
        <DailyColumns
          series={[{ key: "new_installs", label: "New installs", color: VIZ[0] }]}
          days={stats.daily}
          value={(d) => d.new_installs}
          unit="devices"
          caption="New installs per day"
        />
      </ChartCard>
      <ChartCard title="Reports per day" aside={`${nf.format(reportsInRange)} reports`}>
        <DailyColumns series={STATE_SERIES} days={stats.daily} value={(d, k) => d[k as keyof typeof d] as number} unit="reports" caption="Reports per day by state" />
      </ChartCard>
      <ChartCard title="Installs per phone" aside={`${nf.format(stats.totals.installs)} installs`} footer="Distinct anonymous devices that sent a session or an attested report.">
        <BarChart series={ONE} rows={installRows} unit="installs" caption="Installs per phone" empty="No installs reported yet." />
      </ChartCard>
      <ChartCard
        title="Downloads per release"
        aside={dl.releases.length ? `${nf.format(dl.total)} downloads` : undefined}
        className="lg:col-span-2"
        footer={
          <>
            GitHub release assets of{" "}
            <a href={`https://github.com/${dl.repo}/releases`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">
              {dl.repo}
            </a>
            , checksums left out{dl.fetched_at ? `; counted ${relativeTime(dl.fetched_at)}` : ""}.{dl.note ? ` ${dl.note}.` : ""}
          </>
        }
      >
        <div className="grid grid-cols-3 gap-3 text-sm">
          {dlSeries.map((s) => (
            <div key={s.key} className="flex min-w-0 flex-col rounded-lg border px-3 py-2">
              <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: s.color }} />
                <span className="truncate">{s.label}</span>
              </span>
              <span className="text-lg font-semibold tabular-nums">{nf.format(dl[s.key as "apk" | "runtime" | "tool"])}</span>
            </div>
          ))}
        </div>
        <BarChart series={dlSeries} rows={dlRows} unit="downloads" caption="Downloads per release" empty={dl.note ?? "No release downloads yet."} />
      </ChartCard>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Performance                                                         */
/* ------------------------------------------------------------------ */

const FAULT_SERIES: Series[] = [
  { key: "kernel", label: "Panics and kernel faults", color: VIZ[0] },
  { key: "host", label: "Host faults", color: VIZ[1] },
  { key: "apps", label: "Jetsam and crashes", color: VIZ[2] },
];

const cell = (v: number | null, unit = "") => (v == null ? "–" : `${v}${unit}`);

const SENSOR_LABEL: Record<ThermalSensor, string> = { soc: "SoC", case: "Case", battery: "Battery" };

function ThermalCharts({ stats }: { stats: TelemetryStats }) {
  const [sensor, setSensor] = useState<ThermalSensor>("soc");
  const label = SENSOR_LABEL[sensor];
  const byPhone: BarRow[] = stats.phones.flatMap((p) => {
    const peak = p.thermal_peaks?.[sensor];
    return peak ? [{
      key: p.key, label: <PhoneName p={p} />, text: p.label, values: { v: peak.avg_peak_c },
      valueLabel: `${peak.avg_peak_c} °C`, detail: `${nf.format(peak.sessions)} sessions`,
    }] : [];
  }).slice(0, 12);
  const byRuntime: BarRow[] = stats.runtimes.flatMap((r) => {
    const peak = r.thermal_peaks?.[sensor];
    return peak && r.runtime_version ? [{
      key: r.runtime_version, label: <span className="font-mono text-xs">{r.runtime_version}</span>,
      text: r.runtime_version, values: { v: peak.avg_peak_c },
      valueLabel: `${peak.avg_peak_c} °C`, detail: `${nf.format(peak.sessions)} sessions`,
    }] : [];
  }).slice(0, 12);
  const max = Math.max(60, ...[...byPhone, ...byRuntime].map((r) => r.values.v));
  const empty = `Not enough ${label} readings yet.`;
  return (
    <ChartCard
      title="Temperatures"
      footer={`Average of session peaks in °C. Each group needs readings from at least ${THERMAL_MIN_DEVICES} opt-in installs for this sensor. Select a phone to compare runtimes on that model; workloads can differ.`}
    >
      <label className="mb-4 flex items-center gap-2 text-sm">
        Sensor
        <select className={SELECT} value={sensor} onChange={(event) => setSensor(event.target.value as ThermalSensor)}>
          {THERMAL_SENSORS.map((id) => <option key={id} value={id}>{SENSOR_LABEL[id]}</option>)}
        </select>
      </label>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="text-sm font-medium">By phone</h4>
          <BarChart series={ONE} rows={byPhone} unit="°C" max={max} caption={`Average ${label} session peak by phone`} empty={empty} />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="text-sm font-medium">By runtime</h4>
          <BarChart series={ONE} rows={byRuntime} unit="°C" max={max} caption={`Average ${label} session peak by runtime`} empty={empty} />
        </div>
      </div>
    </ChartCard>
  );
}

function DeviceFrameRates({ phones, onPhone }: { phones: PhoneStats[]; onPhone?: (key: string) => void }) {
  const [sort, setSort] = useState<"average" | "minimum">("average");
  const field = sort === "average" ? "fps_avg" : "fps_min";
  const rows = phones
    .filter((p) => p.fps_avg != null)
    .sort((a, b) => (b[field] ?? -1) - (a[field] ?? -1) || a.label.localeCompare(b.label))
    .slice(0, 12);
  const scale = Math.max(120, ...rows.map((p) => p.fps_avg ?? 0));
  return (
    <ChartCard
      title="Frame rates by device"
      aside={
        <label className="flex items-center gap-2">
          Rank by
          <select className={SELECT} value={sort} onChange={(e) => setSort(e.target.value === "minimum" ? "minimum" : "average")}>
            <option value="average">Average FPS</option>
            <option value="minimum">Minimum FPS</option>
          </select>
        </label>
      }
      footer="Each bar shows the average and the line marks the lowest recorded FPS. Session workloads and sample counts vary."
    >
      {rows.length ? (
        <ol className="flex flex-col divide-y">
          {rows.map((p) => (
            <li key={p.key} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(9rem,1fr)_minmax(7rem,2fr)_7rem] sm:items-center">
              <div className="min-w-0">
                {onPhone ? (
                  <button type="button" onClick={() => onPhone(p.key)} className="text-left text-sm font-medium hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                    {p.label}
                  </button>
                ) : <span className="text-sm font-medium"><PhoneName p={p} /></span>}
                <div className="text-xs tabular-nums text-muted-foreground">{nf.format(p.sessions)} {p.sessions === 1 ? "session" : "sessions"}</div>
              </div>
              <div className="relative h-2.5 rounded-full bg-muted" aria-hidden>
                <div className="h-full rounded-full bg-[var(--viz-1)]" style={{ width: `${(p.fps_avg ?? 0) / scale * 100}%` }} />
                {p.fps_min != null ? (
                  <div className="absolute top-[-3px] h-4 w-0.5 -translate-x-1/2 rounded bg-foreground ring-1 ring-card" style={{ left: `${Math.min(100, p.fps_min / scale * 100)}%` }} />
                ) : null}
              </div>
              <div className="flex flex-wrap gap-x-2 text-sm tabular-nums sm:block sm:text-right">
                <span className="font-semibold">{p.fps_avg} avg FPS</span>
                {p.fps_min != null ? <span className="text-xs text-muted-foreground sm:block">{p.fps_min} minimum</span> : null}
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="py-6 text-sm text-muted-foreground">No frame-rate measurements for these devices yet.</p>}
    </ChartCard>
  );
}

export function PerformanceSection({ stats, summary, sessions, onPhone }: {
  stats: TelemetryStats;
  summary: TelemetrySummary[];
  sessions?: TelemetrySession[];
  onPhone?: (key: string) => void;
}) {
  const withSessions = stats.phones.filter((p) => p.sessions > 0);
  const recent = sessions?.filter((s) => s.created_at >= stats.since && s.metrics?.fps?.avg != null).slice(0, 20);
  const engineRows: BarRow[] = (stats.engines ?? []).flatMap((engine) => {
    if (engine.fps_avg == null) return [];
    const label = runtimeEngineLabel(engine.runtime_engine);
    return [{
      key: engine.runtime_engine ?? "unknown",
      label,
      text: label,
      values: { v: engine.fps_avg },
      valueLabel: `${engine.fps_avg} FPS`,
      detail: `min ${cell(engine.fps_min)} FPS · ${nf.format(engine.sessions)} sessions`,
    }];
  });
  const faultRows: BarRow[] = withSessions
    .map((p) => ({ p, kernel: p.panics + p.kernel_faults, host: p.host_faults, apps: p.jetsam + p.crashes }))
    .filter((x) => x.kernel + x.host + x.apps > 0)
    .sort((a, b) => b.kernel + b.host + b.apps - (a.kernel + a.host + a.apps))
    .slice(0, 12)
    .map(({ p, kernel, host, apps }) => ({
      key: p.key,
      label: <PhoneName p={p} />,
      text: p.label,
      values: { kernel, host, apps },
      detail: `${((kernel + host + apps) / Math.max(1, p.sessions)).toFixed(1)} per session · ${p.panics} panic${p.panics === 1 ? "" : "s"}`,
    }));
  const runtimeRows: BarRow[] = stats.runtimes
    .filter((r) => r.fps_avg != null)
    .slice(0, 12)
    .map((r) => ({
      key: r.runtime_version || "unknown",
      label: <span className="font-mono text-xs">{r.runtime_version || "unknown"}</span>,
      text: r.runtime_version || "unknown",
      values: { v: r.fps_avg ?? 0 },
      valueLabel: `${r.fps_avg} fps`,
      detail: `min ${cell(r.fps_min)} fps · ${nf.format(r.sessions)} sessions · ${nf.format(r.faults)} faults`,
    }));
  const adoption = (list: Array<{ v: string; devices: number }>): BarRow[] =>
    list
      .filter((x) => x.devices > 0)
      .slice(0, 10)
      .map((x) => ({ key: x.v || "unknown", label: <span className="font-mono text-xs">{x.v || "unknown"}</span>, text: x.v || "unknown", values: { v: x.devices } }));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <DeviceFrameRates phones={withSessions} onPhone={onPhone} />
        <ChartCard title="Faults per phone" aside="all sessions">
          <BarChart series={FAULT_SERIES} rows={faultRows} unit="faults" caption="Faults per phone by type" empty="No faults recorded." />
        </ChartCard>
      </div>
      {recent ? (
        <ChartCard title="Recent session performance" aside={`${recent.length} sessions`} footer="Read left to right in upload order. Each point summarizes one session. Select a device to see its runs.">
          {recent.length ? <TelemetryTrends reports={recent} label="sessions" /> : <p className="py-4 text-sm text-muted-foreground">No sessions with measured FPS in this period.</p>}
        </ChartCard>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Average FPS by engine" footer="A run's engine is read from its own log. Older runs may be unrecorded.">
          <BarChart series={ONE} rows={engineRows} unit="fps" max={120} caption="Average FPS by engine" empty="No engine measurements available." />
        </ChartCard>
        <ChartCard title="Average FPS per runtime" aside="newest first">
          <BarChart series={ONE} rows={runtimeRows} unit="fps" max={60} caption="Average FPS per runtime version" empty="No session telemetry yet." />
        </ChartCard>
        <ChartCard title="Version adoption" aside="devices per version" className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <h4 className="text-xs font-medium text-muted-foreground">Runtime</h4>
              <BarChart series={ONE} rows={adoption(stats.runtimes.map((r) => ({ v: r.runtime_version, devices: r.devices })))} unit="devices" caption="Devices per runtime version" empty="None yet." />
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <h4 className="text-xs font-medium text-muted-foreground">OneOS app</h4>
              <BarChart series={ONE} rows={adoption(stats.apps.map((a) => ({ v: a.app_version, devices: a.devices })))} unit="devices" caption="Devices per app version" empty="None yet." />
            </div>
          </div>
        </ChartCard>
      </div>

      <ThermalCharts stats={stats} />
      <ChartCard title="Per phone" aside={`${stats.phones.length} phone${stats.phones.length === 1 ? "" : "s"}`}>
        {stats.phones.length ? (
          <DataTable
            caption="Installs, sessions, FPS, faults and reports per phone"
            head={
              <tr>
                <th className={TH}>Phone</th>
                <th className={cn(TH, "text-right")}>Installs</th>
                <th className={cn(TH, "text-right")}>Sessions</th>
                <th className={cn(TH, "text-right")}>Avg FPS</th>
                <th className={cn(TH, "text-right")}>Min FPS</th>
                <th className={cn(TH, "text-right")}>Panics</th>
                <th className={cn(TH, "text-right")}>Kernel</th>
                <th className={cn(TH, "text-right")}>Host</th>
                <th className={cn(TH, "text-right")}>Jetsam</th>
                <th className={cn(TH, "text-right")}>Crashes</th>
                <th className={cn(TH, "text-right")}>Reports</th>
              </tr>
            }
          >
            {stats.phones.map((p) => (
              <tr key={p.key} className="hover:bg-muted/40">
                <td className={TD}>
                  <div className="flex min-w-0 flex-col">
                    <PhoneName p={p} />
                    {onPhone ? (
                      <button type="button" onClick={() => onPhone(p.key)} className="w-fit text-xs text-muted-foreground hover:text-foreground hover:underline">
                        Only this phone
                      </button>
                    ) : null}
                  </div>
                </td>
                <td className={TDN}>{nf.format(p.installs)}</td>
                <td className={TDN}>{nf.format(p.sessions)}</td>
                <td className={TDN}>{cell(p.fps_avg)}</td>
                <td className={TDN}>{cell(p.fps_min)}</td>
                <td className={TDN}>{p.panics}</td>
                <td className={TDN}>{p.kernel_faults}</td>
                <td className={TDN}>{p.host_faults}</td>
                <td className={TDN}>{p.jetsam}</td>
                <td className={TDN}>{p.crashes}</td>
                <td className={TDN}>
                  {nf.format(p.reports)}
                  {p.reports_fixed ? <span className="text-muted-foreground"> ({p.reports_fixed} fixed)</span> : null}
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <p className="text-sm text-muted-foreground">No phone has sent a session or report yet.</p>
        )}
      </ChartCard>

      <ChartCard title="Per phone and runtime" aside="newest groups first">
        {summary.length ? (
          <DataTable
            caption="Sessions per phone and runtime version"
            head={
              <tr>
                <th className={TH}>Phone</th>
                <th className={TH}>Runtime</th>
                <th className={cn(TH, "text-right")}>Sessions</th>
                <th className={cn(TH, "text-right")}>Avg FPS</th>
                <th className={cn(TH, "text-right")}>Min FPS</th>
                <th className={cn(TH, "text-right")}>SoC max</th>
                <th className={cn(TH, "text-right")}>Discharge</th>
                <th className={cn(TH, "text-right")}>Faults</th>
                <th className={cn(TH, "text-right")}>Last</th>
              </tr>
            }
          >
            {summary.map((g) => (
              <tr key={JSON.stringify([g.device_slug || g.device_model, g.runtime_engine, g.runtime_version])} className="hover:bg-muted/40">
                <td className={TD}>{phoneReportLabel(g)}</td>
                <td className={TD}>
                  <div className="text-sm">{runtimeEngineLabel(g.runtime_engine)}</div>
                  {g.runtime_version ? <div className="font-mono text-xs text-muted-foreground">{g.runtime_version}</div> : null}
                </td>
                <td className={TDN}>
                  {g.sessions}
                  {g.devices > 1 ? <span className="text-muted-foreground"> / {g.devices} devices</span> : null}
                </td>
                <td className={TDN}>{cell(g.fps_avg)}</td>
                <td className={TDN}>{cell(g.fps_min)}</td>
                <td className={TDN}>{cell(g.soc_max_c, " °C")}</td>
                <td className={TDN}>{cell(g.discharge_avg_ma, " mA")}</td>
                <td className={TDN}>{g.panics + g.kernel_faults + g.host_faults}</td>
                <td className={cn(TDN, "text-xs text-muted-foreground")}>
                  <time dateTime={g.last_at} suppressHydrationWarning>
                    {relativeTime(g.last_at)}
                  </time>
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <p className="text-sm text-muted-foreground">No session telemetry yet. It appears here when users turn on performance telemetry in the OneOS app.</p>
        )}
      </ChartCard>
    </div>
  );
}

/** Admin only: the most common failed parts from metrics.failed[].part. */
export function FailedPartsChart({ stats }: { stats: TelemetryStats }) {
  const label = new Map(stats.phones.map((p) => [p.key, p.label]));
  const rows: BarRow[] = (stats.top_failed ?? []).map((f) => ({
    key: f.part,
    label: <span className="font-mono text-xs">{f.part}</span>,
    text: f.part,
    values: { v: f.count },
    detail: `${f.devices} device${f.devices === 1 ? "" : "s"} · ${f.phones.map((k) => label.get(k) ?? k).join(", ")}`,
  }));
  return (
    <ChartCard title="Most common failed parts" aside="admin only">
      <BarChart series={ONE} rows={rows} unit="failures" caption="Most common failed parts" empty="No failed parts recorded." />
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Report filters, list, table, pager                                  */
/* ------------------------------------------------------------------ */

const SELECT =
  "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

export function ReportFiltersBar({
  value,
  phones,
  admin,
  onChange,
}: {
  value: ReportFilters;
  phones: Array<{ key: string; label: string }>;
  admin?: boolean;
  onChange: (f: ReportFilters) => void;
}) {
  const [q, setQ] = useState(value.q ?? "");
  useEffect(() => setQ(value.q ?? ""), [value.q]);
  const set = (patch: Partial<ReportFilters>) => onChange({ ...value, ...patch, offset: undefined });
  const known = phones.some((p) => p.key === value.device);
  return (
    <form
      role="search"
      className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center"
      onSubmit={(e) => {
        e.preventDefault();
        set({ q: q.trim() || undefined });
      }}
    >
      <div className="relative col-span-2 sm:min-w-56 sm:flex-1">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onBlur={() => (q.trim() || undefined) !== value.q && set({ q: q.trim() || undefined })}
          placeholder="Search text, version, #id"
          aria-label="Search reports"
          className="pl-9"
        />
      </div>
      <select aria-label="Phone" className={SELECT} value={value.device ?? ""} onChange={(e) => set({ device: e.target.value || undefined })}>
        <option value="">All phones</option>
        {phones.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label}
          </option>
        ))}
        {value.device && !known ? <option value={value.device}>{value.device}</option> : null}
      </select>
      <select aria-label="State" className={SELECT} value={value.state ?? ""} onChange={(e) => set({ state: (e.target.value || undefined) as ReportIssueState | undefined })}>
        <option value="">All states</option>
        {(["open", "completed", "closed", "unknown"] as const).map((s) => (
          <option key={s} value={s}>
            {STATE_TEXT[s]}
          </option>
        ))}
      </select>
      {admin ? (
        <>
          <select aria-label="Log bundle" className={SELECT} value={value.bundle ?? ""} onChange={(e) => set({ bundle: (e.target.value || undefined) as "0" | "1" | undefined })}>
            <option value="">Any bundle</option>
            <option value="1">With bundle</option>
            <option value="0">No bundle</option>
          </select>
          <select aria-label="Attested" className={SELECT} value={value.attested ?? ""} onChange={(e) => set({ attested: (e.target.value || undefined) as "0" | "1" | undefined })}>
            <option value="">Attested or not</option>
            <option value="1">Attested</option>
            <option value="0">Not attested</option>
          </select>
        </>
      ) : null}
      <select aria-label="Sort" className={SELECT} value={value.sort ?? "newest"} onChange={(e) => set({ sort: e.target.value as ReportSort })}>
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
        <option value="fps">Highest FPS</option>
        <option value="faults">Most faults</option>
      </select>
    </form>
  );
}

function reportTitle(r: Report): string {
  return r.broken_excerpt || `Report #${r.id}`;
}

function IssueLink({ r, className }: { r: Report; className?: string }) {
  if (!r.issue_url) return null;
  return (
    <a href={r.issue_url} target="_blank" rel="noopener noreferrer" className={cn("inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground hover:underline", className)}>
      {r.issue_number ? `#${r.issue_number}` : "Issue"}
      <ExternalLink aria-hidden className="size-3" />
      <span className="sr-only">GitHub issue</span>
    </a>
  );
}

function Phone({ r }: { r: Report }) {
  return r.device_slug ? (
    <Link to="/device/$slug" params={{ slug: r.device_slug }} className="hover:text-foreground hover:underline">
      {phoneReportLabel(r)}
    </Link>
  ) : (
    <span>{phoneReportLabel(r)}</span>
  );
}

/** The public report list: one card per report. */
export function ReportCards({ reports }: { reports: Report[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {reports.map((r) => (
        <li key={r.id} className="group relative flex flex-col gap-2 rounded-[14px] border bg-card p-4 transition-colors hover:bg-muted/30">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link to="/reports/$id" params={{ id: String(r.id) }} className="min-w-0 flex-1 font-medium break-words after:absolute after:inset-0 after:rounded-[14px] hover:underline">
              {reportTitle(r)}
            </Link>
            <StateBadge state={r.issue_state} />
          </div>
          <div className="relative z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono">#{r.id}</span>
            <Phone r={r} />
            {r.metrics?.runtime_engine ? <span>{runtimeEngineLabel(r.metrics.runtime_engine)}</span> : null}
            {r.runtime_version ? <span className="font-mono">{r.runtime_version}</span> : null}
            <IssueLink r={r} />
            <time dateTime={r.created_at} title={formatDate(r.created_at)} suppressHydrationWarning>
              {relativeTime(r.created_at)}
            </time>
          </div>
          <div className="relative z-10 empty:hidden">
            <TelemetryPills metrics={r.metrics} attested={r.attested} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function SortHead({ label, asc, desc, sort, onSort, className }: { label: string; asc?: ReportSort; desc: ReportSort; sort: ReportSort; onSort: (s: ReportSort) => void; className?: string }) {
  const active = sort === desc || sort === asc;
  const next = sort === desc && asc ? asc : desc;
  return (
    <th className={cn(TH, className)} aria-sort={active ? (sort === asc ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(next)} className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground")}>
        {label}
        {active ? sort === asc ? <ArrowUp aria-hidden className="size-3" /> : <ArrowDown aria-hidden className="size-3" /> : null}
      </button>
    </th>
  );
}

/** The admin report table: sortable by date, FPS and faults; one-click bundle download and issue link. */
export function ReportsTable({ reports, sort, onSort }: { reports: Report[]; sort: ReportSort; onSort: (s: ReportSort) => void }) {
  const faults = (r: Report) => (r.metrics?.faults?.panics ?? 0) + (r.metrics?.faults?.kernel_faults ?? 0) + (r.metrics?.faults?.host_faults ?? 0);
  return (
    <DataTable
      caption="App reports"
      head={
        <tr>
          <SortHead label="Filed" desc="newest" asc="oldest" sort={sort} onSort={onSort} />
          <th className={TH}>Report</th>
          <th className={TH}>State</th>
          <SortHead label="FPS" desc="fps" sort={sort} onSort={onSort} className="text-right" />
          <SortHead label="Faults" desc="faults" sort={sort} onSort={onSort} className="text-right" />
          <th className={TH}>Versions</th>
          <th className={TH}>Issue</th>
          <th className={TH}>Bundle</th>
        </tr>
      }
    >
      {reports.map((r) => (
        <tr key={r.id} className="hover:bg-muted/40">
          <td className={cn(TD, "text-xs whitespace-nowrap text-muted-foreground")}>
            <time dateTime={r.created_at} title={formatDate(r.created_at)} suppressHydrationWarning>
              {relativeTime(r.created_at)}
            </time>
          </td>
          <td className={cn(TD, "max-w-[22rem]")}>
            <Link to="/reports/$id" params={{ id: String(r.id) }} className="line-clamp-2 font-medium break-words hover:underline">
              <span className="font-mono text-muted-foreground">#{r.id}</span> {reportTitle(r)}
            </Link>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <Phone r={r} />
              {r.attested ? <span className="text-works-fg">attested</span> : <span>not attested</span>}
            </div>
          </td>
          <td className={TD}>
            <StateBadge state={r.issue_state} />
          </td>
          <td className={TDN}>{r.metrics?.fps?.avg ?? "–"}</td>
          <td className={cn(TDN, faults(r) ? "font-medium text-broken-fg" : "")}>{r.metrics?.faults ? faults(r) : "–"}</td>
          <td className={cn(TD, "font-mono text-xs whitespace-nowrap text-muted-foreground")}>
            <div>{r.runtime_version || "–"}</div>
            <div>{r.app_version || "–"}</div>
          </td>
          <td className={cn(TD, "text-xs text-muted-foreground")}>
            <IssueLink r={r} />
          </td>
          <td className={TD}>
            {r.has_bundle ? (
              <a
                href={`/api/reports/${r.id}/bundle`}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap hover:bg-muted"
                aria-label={`Download log bundle of report ${r.id}`}
              >
                <Download aria-hidden className="size-3.5" />
                Bundle
              </a>
            ) : (
              <span className="text-xs text-muted-foreground">–</span>
            )}
          </td>
        </tr>
      ))}
    </DataTable>
  );
}

export function Pager({ offset, total, limit, onOffset, what }: { offset: number; total: number; limit: number; onOffset: (o: number) => void; what: string }) {
  if (total <= limit && offset === 0) return total ? <p className="text-xs text-muted-foreground tabular-nums">{nf.format(total)} {what}</p> : null;
  const from = total ? offset + 1 : 0;
  const to = Math.min(total, offset + limit);
  const btn = "h-8 rounded-md border px-3 text-sm hover:bg-muted disabled:pointer-events-none disabled:opacity-50";
  return (
    <nav aria-label={`${what} pages`} className="flex items-center justify-between gap-3 text-xs text-muted-foreground tabular-nums">
      <span>
        {nf.format(from)}–{nf.format(to)} of {nf.format(total)} {what}
      </span>
      <span className="flex gap-2">
        <button type="button" className={btn} disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - limit))}>
          Previous
        </button>
        <button type="button" className={btn} disabled={offset + limit >= total} onClick={() => onOffset(offset + limit)}>
          Next
        </button>
      </span>
    </nav>
  );
}

export function SectionNote({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}
