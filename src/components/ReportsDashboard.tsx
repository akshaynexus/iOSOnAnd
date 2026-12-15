// The reports dashboards shared by /reports (public) and the admin reports
// panel: KPI tiles, the Overview charts (sessions, new installs, reports per
// day, installs per phone, downloads per release), interactive comparisons,
// the report filters and public report cards,
// and the sortable report table (admin), and the pager. Data comes from
// GET /api/telemetry/stats, GET /api/telemetry and GET /api/reports; nothing
// here exposes a device fingerprint, a bundle key or settings (the admin-only
// fields only arrive in an admin's responses).
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, ExternalLink, Search, ShieldCheck, CircleCheck, CircleDashed, CircleSlash, CircleAlert } from "lucide-react";
import { BarChart, ChartCard, DataTable, TD, TDN, TH, VIZ, nf, type BarRow, type Series } from "@/components/charts";
import { TelemetryTrends } from "@/components/SessionTrends";
import { TelemetryPills } from "@/components/ReportTelemetry";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PhoneStats, Report, ReportFilters, ReportIssueState, ReportSort, StatsDays, TelemetrySession, TelemetryStats, TelemetrySummary } from "@/lib/client";
import { phoneReportLabel, runtimeEngineLabel, runtimeLabel } from "@/lib/reportLabels";
import { THERMAL_MIN_DEVICES, THERMAL_SENSORS, type ThermalSensor } from "@/lib/thermalPeaks";
import { cn, formatDate, relativeTime } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Report state                                                        */
/* ------------------------------------------------------------------ */

export const STATE_TEXT: Record<ReportIssueState, string> = { open: "Reported", completed: "Fixed", closed: "Closed", unknown: "Pending" };

const STATUS = {
  open: { icon: CircleAlert, color: "text-progress-fg" },
  completed: { icon: CircleCheck, color: "text-works-fg" },
  closed: { icon: CircleSlash, color: "text-muted-foreground" },
  unknown: { icon: CircleDashed, color: "text-muted-foreground" },
};

export function StateBadge({ state, className }: { state: ReportIssueState; className?: string }) {
  const s = STATUS[state] ? state : "unknown";
  const { icon: Icon, color } = STATUS[s];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", color, className)}>
      <Icon className="size-4" aria-hidden />{STATE_TEXT[s]}
    </span>
  );
}

const ReportDistributionCharts = lazy(() => import("./ReportDistributionCharts"));
const ReportActivity = lazy(() => import("./ReportActivity"));
export type GroupSelection = Pick<ReportFilters, "device" | "runtime">;

export function GroupFilters({ stats, value, onChange }: {
  stats?: TelemetryStats | null;
  value: GroupSelection;
  onChange: (next: GroupSelection) => void;
}) {
  const phones = stats?.options.phones ?? [];
  const runtimes = stats?.options.runtimes ?? [];
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground sm:flex-none">
        Device
        <select className={cn(SELECT, "w-full text-foreground sm:w-48")} value={value.device ?? ""}
          onChange={(e) => onChange({ device: e.target.value || undefined, runtime: value.runtime })}>
          <option value="">All devices</option>
          {phones.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          {value.device && !phones.some((p) => p.key === value.device) && <option value={value.device}>{value.device}</option>}
        </select>
      </label>
      <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground sm:flex-none">
        Runtime
        <select className={cn(SELECT, "w-full text-foreground sm:w-44")} value={value.runtime === undefined ? "" : "v:" + value.runtime}
          onChange={(e) => onChange({ device: value.device, runtime: e.target.value ? e.target.value.slice(2) : undefined })}>
          <option value="">All runtimes</option>
          {runtimes.map((v) => <option key={v} value={"v:" + v}>{runtimeLabel(v)}</option>)}
          {value.runtime !== undefined && !runtimes.includes(value.runtime) && <option value={"v:" + value.runtime}>{runtimeLabel(value.runtime)}</option>}
        </select>
      </label>
      {(value.device || value.runtime !== undefined) && (
        <button type="button" className="h-9 px-2 text-sm font-medium hover:underline" onClick={() => onChange({ device: undefined, runtime: undefined })}>Reset</button>
      )}
    </div>
  );
}

export function ReportsKpis({ stats }: { stats: TelemetryStats }) {
  const t = stats.totals;
  const items = [
    ["Sessions", nf.format(t.sessions), count(stats.runtimes.filter((r) => r.sessions).length, "runtime")],
    ["Installs", nf.format(t.installs), count(t.phones, "device model")],
    ["Average FPS", cell(t.fps_avg), count(t.faults, "fault")],
    ["Reports", nf.format(t.reports), `${t.reports_open} open · ${t.reports_fixed} fixed`],
  ];
  return (
    <dl aria-label="All-time totals" className="grid grid-cols-2 gap-y-4 border-y py-4 sm:grid-cols-4">
      {items.map(([label, value, detail]) => (
        <div key={label} className="min-w-0 px-3 even:border-l sm:border-l sm:px-5 sm:first:border-l-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="my-1 text-3xl font-semibold tracking-tight tabular-nums">{value}</dd>
          <dd className="text-xs text-muted-foreground tabular-nums">{detail}</dd>
        </div>
      ))}
    </dl>
  );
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

export function OverviewCharts({ stats, onDays, onGroup, onCompare }: {
  stats: TelemetryStats;
  onDays: (days: StatsDays) => void;
  onGroup: (group: GroupSelection) => void;
  onCompare: () => void;
}) {
  const ranked = stats.device
    ? stats.groups.map((g) => ({ ...g, key: g.runtime_version, label: runtimeLabel(g.runtime_version) }))
    : [...stats.phones].sort((a, b) => b.sessions - a.sessions || b.installs - a.installs);
  const top = ranked.slice(0, 5);
  const max = Math.max(1, ...top.map((g) => g.sessions));
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h3 className="text-base font-semibold">Daily activity</h3>
          <DaysTabs days={stats.days} onChange={onDays} />
        </header>
        <Suspense fallback={<div className="h-80 animate-pulse bg-muted" role="status" aria-label="Loading activity" />}>
          <ReportActivity daily={stats.daily} />
        </Suspense>
      </section>
      <section className="flex min-w-0 flex-col rounded-xl border bg-card">
        <header className="flex min-h-[61px] flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h3 className="text-base font-semibold">{stats.device ? "Runtime performance" : "Device performance"}</h3>
          <button type="button" className="text-sm font-medium underline-offset-4 hover:underline" onClick={onCompare}>
            Compare all ({ranked.length})
          </button>
        </header>
        {top.length ? <ol className="divide-y px-4">
          {top.map((g) => (
            <li key={g.key}>
              <button type="button" className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-2"
                onClick={() => stats.device && stats.runtime != null ? onCompare() : onGroup(stats.device ? { runtime: g.key } : { device: g.key })}>
                <span className="font-medium [overflow-wrap:anywhere]">{g.label}</span>
                <span className="font-semibold tabular-nums">{g.sessions ? cell(g.fps_avg, " FPS") : count(g.reports, "report")}</span>
                <span className="h-1.5 overflow-hidden rounded-sm bg-muted" aria-hidden>
                  <span className="block h-full rounded-sm bg-viz-1" style={{ width: `${100 * g.sessions / max}%` }} />
                </span>
                <span className="text-right text-xs text-muted-foreground tabular-nums">{count(g.sessions, "session")}</span>
              </button>
            </li>
          ))}
        </ol> : <p className="p-5 text-sm text-muted-foreground">No uploads for this device and runtime.</p>}
        <p className="mt-auto px-4 py-3 text-xs text-muted-foreground">Ranked by all-time sessions</p>
      </section>
      <Suspense fallback={<div role="status" aria-label="Loading downloads and installs" className="h-96 animate-pulse rounded-xl bg-muted lg:col-span-2" />}>
        <ReportDistributionCharts stats={stats} select={(device) => onGroup({ device })} />
      </Suspense>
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
  const [sensor, setSensor] = useState<ThermalSensor>(() =>
    (["case", "battery", "soc"] as const).find((id) =>
      [...stats.phones, ...stats.runtimes].some((group) => group.thermal_peaks?.[id])
    ) ?? "case"
  );
  const label = SENSOR_LABEL[sensor];
  const byPhone: BarRow[] = stats.phones.flatMap((p) => {
    const peak = p.thermal_peaks?.[sensor];
    return peak ? [{
      key: p.key, label: <PhoneName p={p} />, text: p.label, values: { v: peak.avg_peak_c },
      valueLabel: `${peak.avg_peak_c} °C`, detail: `${nf.format(peak.sessions)} sessions`,
    }] : [];
  }).sort((a, b) => b.values.v - a.values.v).slice(0, 12);
  const byRuntime: BarRow[] = stats.runtimes.flatMap((r) => {
    const peak = r.thermal_peaks?.[sensor];
    return peak && r.runtime_version ? [{
      key: r.runtime_version, label: <span className="font-mono text-xs">{r.runtime_version}</span>,
      text: r.runtime_version, values: { v: peak.avg_peak_c },
      valueLabel: `${peak.avg_peak_c} °C`, detail: `${nf.format(peak.sessions)} sessions`,
    }] : [];
  }).sort((a, b) => b.values.v - a.values.v).slice(0, 12);
  const max = Math.max(60, ...[...byPhone, ...byRuntime].map((r) => r.values.v));
  const empty = `Not enough ${label} readings yet.`;
  return (
    <ChartCard
      title="Average peaks by group"
      aside="All time"
      footer={`Each sensor needs readings from at least ${THERMAL_MIN_DEVICES} distinct installs per group. Workloads vary.`}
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

const DIMENSIONS = { phone: "Device", runtime: "Runtime", engine: "Engine" };
type Dimension = keyof typeof DIMENSIONS;
type Metric = "fps_avg" | "fps_min" | "sessions";
const METRICS = { fps_avg: "Average FPS", fps_min: "Minimum FPS", sessions: "Sessions" };
const count = (n: number, noun: string) => `${nf.format(n)} ${noun}${n === 1 ? "" : "s"}`;
const engineKey = (engine: unknown) => String(engine ?? "");

type ComparisonRow = {
  key: string;
  label: string;
  sessions: number;
  fps_avg: number | null;
  fps_min: number | null;
  versions?: number;
  phone?: PhoneStats;
  reports?: number;
  installs?: number;
  faults?: number;
};

function comparisonRows(stats: TelemetryStats, by: Dimension): ComparisonRow[] {
  if (by === "phone") {
    const versions = new Map<string, number>();
    for (const g of stats.groups) versions.set(g.device_key, (versions.get(g.device_key) ?? 0) + 1);
    return stats.phones.map((p) => ({
      ...p, phone: p, versions: versions.get(p.key), faults: p.panics + p.kernel_faults + p.host_faults + p.jetsam + p.crashes,
    }));
  }
  if (by === "runtime") return stats.runtimes.map((r) => ({
    ...r, key: r.runtime_version, label: runtimeLabel(r.runtime_version), installs: r.devices,
  }));
  return (stats.engines ?? []).map((e) => ({
    ...e, key: engineKey(e.runtime_engine), label: runtimeEngineLabel(e.runtime_engine),
  }));
}

function Breakdown({ row, by, stats, summary, onGroup }: {
  row: ComparisonRow;
  by: Dimension;
  stats: TelemetryStats;
  summary: TelemetrySummary[];
  onGroup?: (filters: GroupSelection) => void;
}) {
  const [offset, setOffset] = useState(0);
  const phone = row.phone;
  const singlePair = !!stats.device && stats.runtime != null;
  // Use the complete aggregates for each release, even when multiple engines
  // ran it or it falls outside the recent engine summaries.
  const showEngines = by === "engine" || singlePair;
  const pairs = showEngines ? [] : stats.groups.filter((g) =>
    phone ? g.device_key === row.key : g.runtime_version === row.key
  );
  const groups = !showEngines ? [] : summary.filter((g) =>
    by === "engine" ? engineKey(g.runtime_engine) === row.key :
      g.device_key === stats.device && g.runtime_version === stats.runtime
  );
  const covered = groups.reduce((total, g) => total + g.sessions, 0);
  return (
    <div className="space-y-3 border-t bg-muted/25 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm tabular-nums empty:hidden">
        {row.installs != null && <span>{count(row.installs, "install")}</span>}
        {row.reports != null && <span>{count(row.reports, "report")}{phone && row.reports > 0 ? ` (${phone.reports_fixed} fixed)` : ""}</span>}
        {row.faults != null && <span>{count(row.faults, "fault")}</span>}
        {phone?.device_slug && <Link to="/device/$slug" params={{ slug: phone.device_slug }} className="underline underline-offset-4">Phone page</Link>}
        {phone && !stats.device && onGroup && <button type="button" onClick={() => onGroup({ device: phone.key })} className="font-medium underline underline-offset-4">Only this phone</button>}
        {by === "runtime" && stats.runtime == null && onGroup && <button type="button" onClick={() => onGroup({ runtime: row.key })} className="font-medium underline underline-offset-4">Only this runtime</button>}
      </div>
      {phone && !!row.faults && <p className="text-xs text-muted-foreground tabular-nums">
        {count(phone.panics, "panic")} · {phone.kernel_faults} kernel · {phone.host_faults} host · {phone.jetsam} jetsam · {phone.crashes} crashes
      </p>}
      {pairs.length > 0 && <>
        <h4 className="font-medium">{phone ? "Runtime versions" : "Devices"}</h4>
        <ul className="divide-y border-y">
          {pairs.slice(offset, offset + 5).map((g) => (
            <li key={JSON.stringify([g.device_key, g.runtime_version])}>
              <button type="button" disabled={!onGroup} onClick={() => onGroup?.({ device: g.device_key, runtime: g.runtime_version })}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 rounded-md py-2.5 text-left tabular-nums enabled:hover:bg-muted sm:px-2">
                <span className="font-medium [overflow-wrap:anywhere]">{phone ? runtimeLabel(g.runtime_version) : g.label}</span>
                <span className="text-right font-medium">{g.fps_avg == null ? "No FPS data" : cell(g.fps_avg, " FPS")}</span>
                {onGroup && <ChevronRight aria-hidden className="row-span-2 size-4 text-muted-foreground" />}
                <span className="col-span-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{count(g.sessions, "session")}</span><span>{count(g.installs, "install")}</span>
                  {g.fps_min != null && <span>Min {cell(g.fps_min, " FPS")}</span>}
                  {!!g.faults && <span>{count(g.faults, "fault")}</span>}
                  {!!g.reports && <span>{count(g.reports, "report")} · {g.reports_fixed} fixed</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {pairs.length > 5 && <Pager what={phone ? "versions" : "devices"} offset={offset} total={pairs.length} limit={5} onOffset={setOffset} />}
      </>}
      {groups.length > 0 && (
        <>
          <h4 className="font-medium">{by === "engine" ? "Phone and runtime" : "Engine breakdown"}</h4>
          <ul className="divide-y border-y">
            {groups.slice(offset, offset + 4).map((g) => (
              <li key={JSON.stringify([g.device_key, g.runtime_version, g.runtime_engine])} className="grid min-w-0 gap-2 py-3 tabular-nums md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:items-center">
                <div className="min-w-0">
                  <div className="font-medium [overflow-wrap:anywhere]">
                    {by === "engine" ? <>{phoneReportLabel(g)} <span className="font-normal text-muted-foreground">· {runtimeLabel(g.runtime_version)}</span></> : runtimeEngineLabel(g.runtime_engine)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {count(g.sessions, "session")} · {count(g.devices, "install")} · <time dateTime={g.last_at} title={formatDate(g.last_at)} suppressHydrationWarning>{relativeTime(g.last_at)}</time>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs md:justify-end">
                  <span className="text-sm font-semibold">{cell(g.fps_avg, " FPS")}</span>
                  <span>Min {cell(g.fps_min, " FPS")}</span>
                  <span>SoC {cell(g.soc_max_c, " °C")}</span>
                  <span>Discharge {cell(g.discharge_avg_ma, " mA")}</span>
                  <span>{count(g.panics + g.kernel_faults + g.host_faults + g.jetsam + g.crashes, "fault")}</span>
                </div>
              </li>
            ))}
          </ul>
          {groups.length > 4 && <Pager what="groups" offset={offset} total={groups.length} limit={4} onOffset={setOffset} />}
        </>
      )}
      {showEngines && covered < row.sessions && <p className="text-xs text-muted-foreground">Recent groups cover {covered} of {row.sessions} sessions.</p>}
      {!row.sessions && <p className="text-sm text-muted-foreground">No sessions recorded.</p>}
    </div>
  );
}

function PerformanceComparison({ stats, summary, onGroup }: PerformanceProps) {
  const [by, setBy] = useState<Dimension>("phone");
  const [metric, setMetric] = useState<Metric>("fps_avg");
  const [expanded, setExpanded] = useState<string | null>(stats.device);
  const [offset, setOffset] = useState(0);
  const reset = (start = 0) => { setOffset(start); setExpanded(null); };
  const missingEngine = stats.engines?.find((e) => e.runtime_engine == null)?.sessions ?? 0;
  const rows = comparisonRows(stats, by).sort((a, b) =>
    (by === "engine" ? Number(!a.key) - Number(!b.key) : 0) ||
    (b[metric] ?? -1) - (a[metric] ?? -1) || b.sessions - a.sessions || a.label.localeCompare(b.label)
  );
  const max = Math.max(metric === "sessions" ? 1 : 60, ...rows.map((r) => r[metric] ?? 0));
  return (
    <section className="min-w-0 overflow-hidden rounded-[14px] border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-base font-semibold">Group by</h3>
          <div role="group" aria-label="Group by" className="flex flex-wrap rounded-lg bg-muted p-1">
            {(Object.keys(DIMENSIONS) as Dimension[]).map((d) => (
              <button key={d} type="button" aria-pressed={by === d} onClick={() => { setBy(d); reset(); }}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs">
                {DIMENSIONS[d]}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">Rank by
          <select className={SELECT} value={metric} onChange={(e) => { setMetric(e.target.value as Metric); reset(); }}>
            {Object.entries(METRICS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
      </div>
      {by === "engine" && missingEngine > 0 && (
        <p className="border-b bg-muted/25 px-4 py-3 text-sm text-muted-foreground">
          {nf.format(stats.totals.sessions - missingEngine)} of {count(stats.totals.sessions, "session")} recorded an engine.
          Older uploads without that field appear separately.
        </p>
      )}
      {!rows.length && <p className="p-6 text-sm text-muted-foreground">No measurements for this selection.</p>}
      <ol className="divide-y">
        {rows.slice(offset, offset + 8).map((r) => {
          const value = r[metric];
          const open = expanded === r.key;
          return (
            <li key={r.key}>
              <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : r.key)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 px-4 py-3 text-left tabular-nums transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:bg-muted/50 sm:grid-cols-[minmax(9rem,1fr)_minmax(6rem,2fr)_8rem_auto]">
                <span className="min-w-0">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{r.label}</span>
                  <span className="block text-xs text-muted-foreground">{metric === "sessions" ? cell(r.fps_avg, " avg FPS") : count(r.sessions, "session")}{r.versions != null && r.versions > 1 && ` · ${count(r.versions, "runtime")}`}</span>
                </span>
                <span aria-hidden className="col-span-full row-start-2 h-2 overflow-hidden rounded-sm bg-muted sm:col-span-1 sm:row-auto sm:h-3">
                  <span className={cn("block h-full rounded-sm", by === "engine" && !r.key ? "bg-muted-foreground" : "bg-viz-1")} style={{ width: `${(value ?? 0) / max * 100}%` }} />
                </span>
                <span className="text-right">
                  <span className="block font-semibold">{value == null ? "No reading" : metric === "sessions" ? count(value, "session") : `${value} FPS`}</span>
                  {metric !== "sessions" && <span className="block text-xs text-muted-foreground">{metric === "fps_avg" ? cell(r.fps_min, " minimum") : cell(r.fps_avg, " average")}</span>}
                </span>
                <ChevronDown aria-hidden className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
              </button>
              {open && <Breakdown row={r} by={by} stats={stats} summary={summary} onGroup={onGroup} />}
            </li>
          );
        })}
      </ol>
      <div className="space-y-2 border-t px-4 py-3 text-xs text-muted-foreground">
        {rows.length > 8 && <Pager what={by === "runtime" ? "versions" : "devices"} offset={offset} total={rows.length} limit={8} onOffset={reset} />}
        All time · {count(stats.totals.sessions, "session")}. Workloads and sample counts vary.
      </div>
    </section>
  );
}

interface PerformanceProps {
  stats: TelemetryStats;
  summary: TelemetrySummary[];
  sessions?: TelemetrySession[];
  onGroup?: (filters: GroupSelection) => void;
  onDays?: (days: StatsDays) => void;
}

export function PerformanceSection({ stats, summary, sessions, onGroup, onDays }: PerformanceProps) {
  const [view, setView] = useState("compare");
  const withSessions = stats.phones.filter((p) => p.sessions > 0);
  const recent = sessions?.filter((s) => s.created_at >= stats.since && s.metrics != null).slice(0, 20);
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
  const adoption = (list: Array<{ v: string; devices: number }>): BarRow[] =>
    list
      .filter((x) => x.devices > 0)
      .sort((a, b) => b.devices - a.devices)
      .slice(0, 10)
      .map((x) => ({ key: x.v || "unknown", label: <span className="font-mono text-xs">{x.v || "unknown"}</span>, text: x.v || "unknown", values: { v: x.devices } }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1 border-b" role="group" aria-label="Performance view">
        {Object.entries({ compare: "Compare", ...(sessions ? { recent: "Recent runs" } : {}), faults: "Faults", thermal: "Temperatures", adoption: "Version adoption" }).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
            className="border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground aria-pressed:text-foreground">
            {label}
          </button>
        ))}
      </div>
      {view === "compare" && <PerformanceComparison key={JSON.stringify([stats.device, stats.runtime])} stats={stats} summary={summary} onGroup={onGroup} />}
      {view === "faults" && (
        <ChartCard title="Faults per phone" aside="All sessions">
          <BarChart series={FAULT_SERIES} rows={faultRows} unit="faults" caption="Faults per phone by type" empty="No faults recorded." />
        </ChartCard>
      )}
      {view === "recent" && recent && (
        <ChartCard title="Recent session performance" aside={onDays && <DaysTabs days={stats.days} onChange={onDays} />} footer="Each point represents one session in upload order.">
          {recent.length ? <TelemetryTrends reports={recent} label="sessions" /> : <p className="py-4 text-sm text-muted-foreground">No sessions in this period.</p>}
        </ChartCard>
      )}
      {view === "thermal" && (
        <>
          {recent && <ChartCard title="Recent runs" aside={onDays && <DaysTabs days={stats.days} onChange={onDays} />}>
            <TelemetryTrends reports={recent} label="sessions" temperatureOnly />
          </ChartCard>}
          <ThermalCharts key={JSON.stringify([stats.device, stats.runtime])} stats={stats} />
        </>
      )}
      {view === "adoption" && (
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
      )}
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
  admin,
  totals,
  onChange,
}: {
  value: ReportFilters;
  admin?: boolean;
  totals?: TelemetryStats["totals"];
  onChange: (f: ReportFilters) => void;
}) {
  const [q, setQ] = useState(value.q ?? "");
  useEffect(() => setQ(value.q ?? ""), [value.q]);
  const set = (patch: Partial<ReportFilters>) => onChange({ ...value, q: q.trim() || undefined, ...patch, offset: undefined });
  const states = [
    [undefined, "All", totals?.reports],
    ["open", "Reported", totals?.reports_open],
    ["completed", "Fixed", totals?.reports_fixed],
    ["closed", "Closed", totals?.reports_closed],
    ["unknown", "Pending", totals?.reports_pending],
  ] as const;
  return (
    <form
      role="search"
      className={cn("flex flex-wrap items-center gap-2", !admin && "justify-between gap-y-3")}
      onSubmit={(e) => {
        e.preventDefault();
        set({ q: q.trim() || undefined });
      }}
    >
      {!admin && <div className="flex w-full flex-wrap gap-1 lg:w-auto lg:mr-auto" role="group" aria-label="Report status">
        {states.map(([state, label, n]) => (n !== 0 || !state || state === value.state) && (
          <button key={label} type="button" aria-pressed={state === value.state} onClick={() => set({ state })}
            className="inline-flex h-9 items-center gap-2 rounded-lg px-3 font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground">
            {label}
            {!value.q && n != null && <span className="text-xs tabular-nums opacity-75">{nf.format(n)}</span>}
          </button>
        ))}
      </div>}
      <div className={cn("relative min-w-36 flex-1", !admin && "lg:max-w-xs")}>
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (!e.target.value && value.q) set({ q: undefined });
          }}
          onBlur={() => (q.trim() || undefined) !== value.q && set({ q: q.trim() || undefined })}
          placeholder="Search reports"
          aria-label="Search reports"
          className="pl-9"
        />
      </div>
      {admin && <select aria-label="State" className={SELECT} value={value.state ?? ""} onChange={(e) => set({ state: (e.target.value || undefined) as ReportIssueState | undefined })}>
        <option value="">All states</option>
        {(["open", "completed", "closed", "unknown"] as const).map((s) => (
          <option key={s} value={s}>
            {STATE_TEXT[s]}
          </option>
        ))}
      </select>}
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
      {r.issue_number ? `Issue #${r.issue_number}` : "GitHub issue"}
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

/** Public reports share a single list, keeping links to both the report and its GitHub issue. */
export function ReportCards({ reports }: { reports: Report[] }) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {reports.map((r) => (
        <li key={r.id} className="group relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-4 py-4 transition-colors hover:bg-muted/35 sm:px-5 md:grid-cols-[7rem_minmax(0,1fr)_auto]">
          <StateBadge state={r.issue_state} className="md:mt-0.5" />
          <div className="col-span-2 row-start-2 min-w-0 space-y-1.5 md:col-span-1 md:col-start-2 md:row-start-1">
            <Link to="/reports/$id" params={{ id: String(r.id) }}
              className="block text-[15px] leading-snug font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 group-hover:underline group-hover:underline-offset-4">
              {reportTitle(r)}
            </Link>
            <div className="relative flex w-fit flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground"><Phone r={r} /></span>
              {r.runtime_version && <span title={r.runtime_version} className="[overflow-wrap:anywhere]">Runtime {runtimeLabel(r.runtime_version)}</span>}
              {r.metrics?.runtime_engine && <span>{runtimeEngineLabel(r.metrics.runtime_engine)}</span>}
              {r.attested && <span className="inline-flex items-center gap-1"><ShieldCheck aria-hidden className="size-3.5" />Attested</span>}
            </div>
            {r.metrics && <div className="empty:hidden"><TelemetryPills metrics={r.metrics} /></div>}
          </div>
          <div className="relative col-start-2 row-start-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground md:col-start-3 md:flex-col md:items-end">
            <time dateTime={r.created_at} title={formatDate(r.created_at)} suppressHydrationWarning>{relativeTime(r.created_at)}</time>
            <div className="flex items-center gap-3 tabular-nums">
              {r.broken_excerpt && <span>#{r.id}</span>}
              <IssueLink r={r} className="font-medium text-foreground" />
            </div>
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
            <div title={r.runtime_version}>{runtimeLabel(r.runtime_version)}</div>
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
