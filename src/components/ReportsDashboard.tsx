// Shared chart, filter and list components for /reports. Private session
// details are fetched separately by AdminSessions.
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, Download, ExternalLink, Search, ShieldCheck, CircleCheck, CircleDashed, CircleSlash, CircleAlert } from "lucide-react";
import { BarChart, ChartCard, KpiGrid, VIZ, count, nf, type BarRow, type Series } from "@/components/charts";
import { TelemetryTrends } from "@/components/SessionTrends";
import { ActivitySkeleton, ChartCardSkeleton, DistributionSkeleton, Loading } from "@/components/Shimmer";
import { TelemetryPills } from "@/components/ReportTelemetry";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NativeSelect } from "@/components/Field";
import { Input } from "@/components/ui/input";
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

const RuntimeFps = lazy(() => import("./RuntimeFps"));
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
  const active = Boolean(value.device || value.runtime !== undefined);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label className="relative grid min-w-0 flex-1 sm:flex-none">
        <span className="sr-only">Device</span>
        <NativeSelect className={cn(SELECT, "h-9 w-full text-foreground sm:w-48")} value={value.device ?? ""}
          onChange={(e) => onChange({ device: e.target.value || undefined, runtime: value.runtime })}>
          <option value="">All devices</option>
          {phones.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          {value.device && !phones.some((p) => p.key === value.device) && <option value={value.device}>{value.device}</option>}
        </NativeSelect>
      </label>
      <label className="relative grid min-w-0 flex-1 sm:flex-none">
        <span className="sr-only">Runtime</span>
        <NativeSelect className={cn(SELECT, "h-9 w-full text-foreground sm:w-44")} value={value.runtime === undefined ? "" : "v:" + value.runtime}
          onChange={(e) => onChange({ device: value.device, runtime: e.target.value ? e.target.value.slice(2) : undefined })}>
          <option value="">All runtimes</option>
          {runtimes.map((v) => <option key={v} value={"v:" + v}>{runtimeLabel(v)}</option>)}
          {value.runtime !== undefined && !runtimes.includes(value.runtime) && <option value={"v:" + value.runtime}>{runtimeLabel(value.runtime)}</option>}
        </NativeSelect>
      </label>
      {active && (
        <button type="button" className="h-9 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => onChange({ device: undefined, runtime: undefined })}>Reset</button>
      )}
    </div>
  );
}

export function ReportsKpis({ stats }: { stats: TelemetryStats }) {
  const t = stats.totals;
  return (
    <KpiGrid label="All-time totals" className="sm:grid-cols-4 lg:grid-cols-4"
      items={[
        { label: "Sessions", value: t.sessions, hint: count(stats.runtimes.filter((r) => r.sessions).length, "runtime") },
        { label: "Installs", value: t.installs, hint: count(t.phones, "device model") },
        { label: "Average FPS", value: t.fps_avg, hint: t.fps_max == null ? "No peak recorded" : `${cell(t.fps_max)} peak FPS` },
        { label: "Reports", value: t.reports, hint: `${t.reports_open} open · ${t.reports_fixed} fixed` },
      ]} />
  );
}

function DateRange({ days, onChange }: { days: StatsDays; onChange: (d: StatsDays) => void }) {
  return (
    <div role="group" aria-label="Date range" className="inline-flex rounded-md border p-0.5">
      {([7, 30, 90] as const).map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={days === d}
          onClick={() => onChange(d)}
          className={cn(
            "h-7 rounded px-2 text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
            days === d ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {d}d
        </button>
      ))}
    </div>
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
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-7">
        <Suspense fallback={<Loading label="Loading activity"><ActivitySkeleton /></Loading>}>
          <ReportActivity daily={stats.daily} range={<DateRange days={stats.days} onChange={onDays} />} />
        </Suspense>
      </div>
      <Suspense fallback={<Loading label="Loading downloads and devices" className="contents"><DistributionSkeleton /></Loading>}>
        <ReportDistributionCharts stats={stats} onGroup={onGroup} onCompare={onCompare} />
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
        <NativeSelect className={SELECT} value={sensor} onChange={(event) => setSensor(event.target.value as ThermalSensor)}>
          {THERMAL_SENSORS.map((id) => <option key={id} value={id}>{SENSOR_LABEL[id]}</option>)}
        </NativeSelect>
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

const RANKING_SIZE = 7;
const DIMENSIONS = { phone: "Device", runtime: "Runtime", engine: "Engine" };
type Dimension = keyof typeof DIMENSIONS;
type Metric = "fps_avg" | "fps_max" | "fps_min" | "sessions";
const METRICS = { fps_avg: "Average FPS", fps_max: "Highest FPS", fps_min: "Minimum FPS", sessions: "Sessions" };
const engineKey = (engine: unknown) => String(engine ?? "");

type ComparisonRow = {
  key: string;
  label: string;
  sessions: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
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
                <span className="text-right font-medium">{g.fps_avg == null ? (g.fps_max == null ? "No FPS data" : "No average") : cell(g.fps_avg, " avg FPS")}</span>
                {onGroup && <ChevronRight aria-hidden className="row-span-2 size-4 text-muted-foreground" />}
                <span className="col-span-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{count(g.sessions, "session")}</span><span>{count(g.installs, "install")}</span>
                  {g.fps_max != null && <span>High {cell(g.fps_max, " FPS")}</span>}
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
                  <span>High {cell(g.fps_max, " FPS")}</span>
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

function PerformanceComparison({
  stats,
  summary,
  onGroup,
  by,
  metric,
  onBy,
  onMetric,
}: PerformanceProps & {
  by: Dimension;
  metric: Metric;
  onBy: (d: Dimension) => void;
  onMetric: (m: Metric) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(by === "phone" ? stats.device : null);
  const [offset, setOffset] = useState(0);
  const reset = (start = 0) => { setOffset(start); setExpanded(null); };
  const changeBy = (next: Dimension) => { reset(0); onBy(next); };
  const changeMetric = (next: Metric) => { reset(0); onMetric(next); };
  const missingEngine = stats.engines?.find((e) => e.runtime_engine == null)?.sessions ?? 0;
  const rows = comparisonRows(stats, by).sort((a, b) =>
    (by === "engine" ? Number(!a.key) - Number(!b.key) : 0) ||
    (b[metric] ?? -1) - (a[metric] ?? -1) || b.sessions - a.sessions || a.label.localeCompare(b.label)
  );
  const max = Math.max(metric === "sessions" ? 1 : 60, ...rows.map((r) => r[metric] ?? 0));
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <h3 className="text-sm font-semibold">{DIMENSIONS[by]} ranking</h3>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select value={by} onValueChange={(v) => { if (v) changeBy(v as Dimension); }}>
            <SelectTrigger aria-label="Group by" size="sm" className="h-8 rounded-md border border-input bg-background px-2.5 text-xs">
              <SelectValue>{DIMENSIONS[by]}</SelectValue>
            </SelectTrigger>
            <SelectContent className="rounded-lg">
              {(Object.entries(DIMENSIONS) as Array<[Dimension, string]>).map(([key, label]) => (
                <SelectItem key={key} value={key} className="rounded-md text-xs">
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={metric} onValueChange={(v) => { if (v) changeMetric(v as Metric); }}>
            <SelectTrigger aria-label="Rank by" size="sm" className="h-8 rounded-md border border-input bg-background px-2.5 text-xs">
              <SelectValue>{METRICS[metric]}</SelectValue>
            </SelectTrigger>
            <SelectContent className="rounded-lg">
              {(Object.entries(METRICS) as Array<[Metric, string]>).map(([key, label]) => (
                <SelectItem key={key} value={key} className="rounded-md text-xs">
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {by === "engine" && missingEngine > 0 && (
        <p className="border-b bg-muted/25 px-4 py-2.5 text-xs text-muted-foreground">
          {nf.format(stats.totals.sessions - missingEngine)} of {count(stats.totals.sessions, "session")} recorded an engine.
          Older uploads without that field appear separately.
        </p>
      )}
      {!rows.length && <p className="p-6 text-sm text-muted-foreground">No measurements for this selection.</p>}
      <ol className="divide-y">
        {rows.slice(offset, offset + RANKING_SIZE).map((r) => {
          const value = r[metric];
          const open = expanded === r.key;
          return (
            <li key={r.key}>
              <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : r.key)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left tabular-nums transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:bg-muted/40">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">{r.label}</span>
                    <span className={cn("shrink-0 text-sm", value == null ? "text-muted-foreground" : "font-semibold")}>
                      {value == null ? "No reading" : metric === "sessions" ? count(value, "session") : `${value} FPS`}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span aria-hidden className={cn("h-1.5 flex-1 overflow-hidden rounded-full bg-muted", value == null && "invisible")}>
                      <span className={cn("block h-full rounded-full transition-[width] duration-500 ease-out", by === "engine" && !r.key ? "bg-muted-foreground" : "bg-viz-1")} style={{ width: `${(value ?? 0) / max * 100}%` }} />
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {metric === "sessions" ? cell(r.fps_avg, " avg FPS") : count(r.sessions, "session")}
                      {r.versions != null && r.versions > 1 && ` · ${count(r.versions, "runtime")}`}
                    </span>
                  </div>
                </div>
                <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
              </button>
              {open && <Breakdown row={r} by={by} stats={stats} summary={summary} onGroup={onGroup} />}
            </li>
          );
        })}
      </ol>
      <div className="space-y-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
        {rows.length > RANKING_SIZE && <Pager what={by === "runtime" ? "versions" : by === "engine" ? "engines" : "devices"} offset={offset} total={rows.length} limit={RANKING_SIZE} onOffset={reset} />}
        <p>All time · {count(stats.totals.sessions, "session")} · {count(stats.totals.faults, "fault")}. Workloads and sample counts vary.</p>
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
  const [by, setBy] = useState<Dimension>("phone");
  const [metric, setMetric] = useState<Metric>("fps_avg");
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

  const views = [
    { key: "compare", label: "FPS" },
    ...(sessions ? [{ key: "recent", label: "Recent runs" }] : []),
    { key: "faults", label: "Faults" },
    { key: "thermal", label: "Temperatures" },
    { key: "adoption", label: "Versions" },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Performance view" className="inline-flex flex-wrap rounded-lg border p-0.5">
          {views.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={view === item.key}
              onClick={() => setView(item.key)}
              className={cn(
                "h-8 rounded-md px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                view === item.key ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {(view === "recent" || view === "thermal") && onDays && <DateRange days={stats.days} onChange={onDays} />}
      </div>
      {view === "compare" && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-12">
          <section className="min-w-0 overflow-hidden rounded-lg border bg-card lg:col-span-7">
            <Suspense fallback={<Loading label="Loading FPS charts"><ChartCardSkeleton className="border-0" chartClassName="h-64" /></Loading>}>
              <RuntimeFps key={JSON.stringify([stats.device, stats.runtime])} groups={stats.groups} engines={stats.engines} summary={summary} />
            </Suspense>
          </section>
          <div className="min-w-0 lg:col-span-5">
            <PerformanceComparison
              key={JSON.stringify([stats.device, stats.runtime])}
              by={by}
              metric={metric}
              onBy={setBy}
              onMetric={setMetric}
              stats={stats}
              summary={summary}
              onGroup={onGroup}
            />
          </div>
        </div>
      )}
      {view === "faults" && (
        <ChartCard title="Faults per phone" aside={count(stats.totals.faults, "fault")}>
          <BarChart series={FAULT_SERIES} rows={faultRows} unit="faults" caption="Faults per phone by type" empty="No faults recorded." />
        </ChartCard>
      )}
      {view === "recent" && recent && (
        <ChartCard title="Recent session performance" footer="Each point represents one session in upload order.">
          {recent.length ? <TelemetryTrends reports={recent} label="sessions" /> : <p className="py-4 text-sm text-muted-foreground">No sessions in this period.</p>}
        </ChartCard>
      )}
      {view === "thermal" && (
        <div className="flex min-w-0 flex-col gap-6">
          {recent && <ChartCard title="Recent runs">
            <TelemetryTrends reports={recent} label="sessions" temperatureOnly />
          </ChartCard>}
          <ThermalCharts key={JSON.stringify([stats.device, stats.runtime])} stats={stats} />
        </div>
      )}
      {view === "adoption" && (
        <ChartCard title="Version adoption" aside="devices per version">
          <div className="grid gap-6 sm:grid-cols-2">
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
/* Report filters, list, pager                                  */
/* ------------------------------------------------------------------ */

const SELECT =
  "w-auto px-2 text-sm pointer-coarse:text-sm";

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
    [undefined, "All statuses", totals?.reports],
    ["open", "Reported", totals?.reports_open],
    ["completed", "Fixed", totals?.reports_fixed],
    ["closed", "Closed", totals?.reports_closed],
    ["unknown", "Pending", totals?.reports_pending],
  ] as const;
  return (
    <form
      role="search"
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        set({ q: q.trim() || undefined });
      }}
    >
      <div className={cn("relative min-w-36 flex-1 mr-auto max-sm:basis-full", !admin && "lg:max-w-sm")}>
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
      <NativeSelect aria-label="Report status" className={cn(SELECT, "max-sm:flex-1")}
        value={value.state ?? ""} onChange={(e) => set({ state: (e.target.value || undefined) as ReportIssueState | undefined })}>
        {states.map(([state, label, n]) => (n !== 0 || !state || state === value.state) && (
          <option key={label} value={state ?? ""}>{label}{!value.q && n != null ? ` (${nf.format(n)})` : ""}</option>
        ))}
      </NativeSelect>
      {admin ? (
        <>
          <NativeSelect aria-label="Log bundle" className={SELECT} value={value.bundle ?? ""} onChange={(e) => set({ bundle: (e.target.value || undefined) as "0" | "1" | undefined })}>
            <option value="">Any bundle</option>
            <option value="1">With bundle</option>
            <option value="0">No bundle</option>
          </NativeSelect>
          <NativeSelect aria-label="Attested" className={SELECT} value={value.attested ?? ""} onChange={(e) => set({ attested: (e.target.value || undefined) as "0" | "1" | undefined })}>
            <option value="">Attested or not</option>
            <option value="1">Attested</option>
            <option value="0">Not attested</option>
          </NativeSelect>
        </>
      ) : null}
      <NativeSelect aria-label="Sort" className={SELECT} value={value.sort ?? "newest"} onChange={(e) => set({ sort: e.target.value as ReportSort })}>
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
        <option value="fps">Top avg FPS</option>
        <option value="faults">Most faults</option>
      </NativeSelect>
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

/** Keep the same row order when the columns stack on small screens. */
export function ReportTable({ reports, admin = false }: { reports: Report[]; admin?: boolean }) {
  const allAttested = reports.length > 0 && reports.every((r) => r.attested);
  const attestation = allAttested && <span className="inline-flex items-center gap-1"><ShieldCheck aria-hidden className="size-3.5" />All attested</span>;
  return (
    <div className="@container overflow-hidden rounded-lg border bg-card">
      {allAttested && <div className="flex border-b bg-muted/50 px-4 py-2 text-xs text-muted-foreground @4xl:hidden">{attestation}</div>}
      <Table aria-label="App reports" className="block table-fixed @4xl:table">
        <TableHeader className="sr-only bg-muted/40 text-xs @4xl:not-sr-only @4xl:table-header-group [&_th]:h-10 [&_th]:text-muted-foreground">
          <TableRow>
            <TableHead scope="col" className="w-32 pl-4">Status</TableHead>
            <TableHead scope="col">
              <div className="flex items-center justify-between gap-2">
                Report
                {attestation}
              </div>
            </TableHead>
            <TableHead scope="col" className="w-44">Device</TableHead>
            <TableHead scope="col" className="w-32">Runtime</TableHead>
            <TableHead scope="col" className="w-28">GitHub</TableHead>
            <TableHead scope="col" className="w-32 pr-4 text-right">Filed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="block @4xl:table-row-group">
          {reports.map((r) => (
            <TableRow key={r.id} className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-4 py-3 @4xl:table-row [&>td]:p-0 [&>td]:whitespace-normal @4xl:[&>td]:px-3 @4xl:[&>td]:py-2">
              <TableCell className="@4xl:pl-4!">
                <StateBadge state={r.issue_state} />
              </TableCell>
              <TableCell className="col-span-2 row-start-2 min-w-0">
                <Link to="/reports/$id" params={{ id: String(r.id) }}
                  className="block leading-snug font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 group-hover:underline group-hover:underline-offset-4">
                  <span className="line-clamp-3 @4xl:line-clamp-2" title={r.broken_excerpt || undefined}>
                    {r.broken_excerpt && <span className="mr-2 text-xs text-muted-foreground tabular-nums">#{r.id}</span>}{reportTitle(r)}
                  </span>
                </Link>
                <div className="relative flex w-fit flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground [&>*]:mt-1">
                  {r.metrics && <TelemetryPills metrics={r.metrics} />}
                  {!allAttested && r.attested && <span className="inline-flex items-center gap-1"><ShieldCheck aria-hidden className="size-3.5" />Attested</span>}
                  {admin && r.has_bundle && (
                    <a href={`/api/reports/${r.id}/bundle`} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                      aria-label={`Download log bundle of report ${r.id}`}>
                      <Download aria-hidden className="size-3.5" />Bundle
                    </a>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-xs font-medium [overflow-wrap:anywhere] @4xl:text-sm">
                <span className="relative"><Phone r={r} /></span>
              </TableCell>
              <TableCell className="max-w-40 text-right text-xs tabular-nums [overflow-wrap:anywhere] @4xl:text-left @4xl:text-sm">
                <span className="line-clamp-2" title={r.runtime_version}>
                  <span className="@4xl:sr-only">Runtime </span>{r.runtime_version ? runtimeLabel(r.runtime_version) : "Unknown"}
                </span>
                {r.metrics?.runtime_engine && <span className="block text-xs text-muted-foreground">{runtimeEngineLabel(r.metrics.runtime_engine)}</span>}
              </TableCell>
              <TableCell className="col-span-2 row-start-4 text-xs @max-4xl:empty:hidden">
                <IssueLink r={r} className="relative font-medium hover:underline" />
              </TableCell>
              <TableCell className="col-start-2 row-start-1 text-right text-xs text-muted-foreground @4xl:pr-4!">
                <time dateTime={r.created_at} title={formatDate(r.created_at)} suppressHydrationWarning>{relativeTime(r.created_at)}</time>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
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
