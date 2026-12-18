// This view mounts only for signed-in admins on the Sessions tab of /reports.
// Fetch private data with the browser session, outside the public SSR loader.
import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import { reducedMotion } from "@/components/motion";
import { ChartCard, KpiGrid, nf } from "@/components/charts";
import { Pager, type GroupSelection } from "@/components/ReportsDashboard";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { getTelemetryStats, listTelemetry, type ReportMetrics, type TelemetrySession, type TelemetryStats } from "@/lib/client";
import { phoneReportLabel, runtimeEngineLabel, runtimeLabel } from "@/lib/reportLabels";
import { cn, formatDate, relativeTime } from "@/lib/utils";

const PAGE = 20;

function clock(t: number): string {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

function sessionFaults(m?: ReportMetrics | null): number {
  const f = m?.faults;
  if (!f) return 0;
  return (f.panics ?? 0) + (f.kernel_faults ?? 0) + (f.host_faults ?? 0) + (f.jetsam ?? 0) + (f.crashes ?? 0);
}

export default function AdminSessions({ device, runtime }: GroupSelection) {
  const [offset, setOffset] = useState(0);
  const [stats, setStats] = useState<TelemetryStats | null>(null);
  const [page, setPage] = useState<{ sessions: TelemetrySession[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    getTelemetryStats({ device, runtime })
      .then((r) => live && setStats(r.stats))
      .catch(() => live && setStats(null));
    return () => { live = false; };
  }, [device, runtime]);

  useEffect(() => {
    let live = true;
    setPage(null);
    setFailed(false);
    setExpanded(null);
    listTelemetry({ device, runtime, limit: PAGE, offset })
      .then((r) => live && setPage(r))
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [device, runtime, offset]);

  const summary = useMemo(() => {
    const list = page?.sessions ?? [];
    const fpsVals = list.map((s) => s.metrics?.fps?.avg).filter((v): v is number => typeof v === "number");
    const peakTemps = list
      .map((s) => s.metrics?.temp?.soc_max_c ?? s.metrics?.temp?.case_max_c ?? s.metrics?.temp?.battery_max_c)
      .filter((v): v is number => typeof v === "number");
    const faults = list.reduce((sum, s) => sum + sessionFaults(s.metrics), 0);
    return {
      total: page?.total ?? stats?.totals.sessions ?? 0,
      avgFps: fpsVals.length ? Math.round((fpsVals.reduce((a, b) => a + b, 0) / fpsVals.length) * 10) / 10 : null,
      maxTemp: peakTemps.length ? Math.round(Math.max(...peakTemps) * 10) / 10 : null,
      faults,
    };
  }, [page, stats]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {page && (
        <KpiGrid
          label="Sessions overview"
          className="sm:grid-cols-4 lg:grid-cols-4"
          items={[
            { label: "Total sessions", value: summary.total, hint: `Showing ${page.sessions.length}` },
            { label: "Page avg FPS", value: summary.avgFps, text: summary.avgFps == null ? "–" : `${summary.avgFps} FPS`, hint: "Across loaded runs" },
            { label: "Peak temperature", value: summary.maxTemp, text: summary.maxTemp == null ? "–" : `${summary.maxTemp} °C`, hint: "Highest sensor reading" },
            { label: "Faults on page", value: summary.faults, hint: "Panics, faults and crashes" },
          ]}
        />
      )}

      {(page?.sessions.length || (stats?.top_failed?.length ?? 0) > 0) && (
        <div className="grid min-w-0 gap-4 lg:grid-cols-12">
          {page?.sessions.length ? (
            <div className="min-w-0 lg:col-span-7">
              <SessionsOverviewChart sessions={page.sessions} onSelect={setExpanded} />
            </div>
          ) : null}
          {stats ? (
            <div className={cn("min-w-0", page?.sessions.length ? "lg:col-span-5" : "lg:col-span-12")}>
              <FailedPartsRechart stats={stats} />
            </div>
          ) : null}
        </div>
      )}

      {failed ? (
        <p role="alert" className="text-sm text-muted-foreground">Could not load sessions.</p>
      ) : !page ? (
        <p role="status" className="text-sm text-muted-foreground">Loading sessions…</p>
      ) : page.sessions.length ? (
        <SessionList sessions={page.sessions} expanded={expanded} onToggle={setExpanded} />
      ) : (
        <p className="rounded-[14px] border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">No sessions recorded.</p>
      )}

      {page && <Pager offset={offset} total={page.total} limit={PAGE} what="sessions" onOffset={setOffset} />}
    </div>
  );
}

type OverviewMetric = "fps" | "temp" | "faults";

function SessionsOverviewChart({
  sessions,
  onSelect,
}: {
  sessions: TelemetrySession[];
  onSelect: (id: number) => void;
}) {
  const [metric, setMetric] = useState<OverviewMetric>("fps");
  const gradId = "sess-" + useId().replace(/[^a-z0-9]/gi, "");
  const animate = !reducedMotion();

  const data = useMemo(
    () =>
      [...sessions].reverse().map((s) => ({
        id: s.id,
        label: `#${s.id}`,
        device: phoneReportLabel(s),
        runtime: runtimeLabel(s.runtime_version),
        fps_avg: s.metrics?.fps?.avg ?? null,
        fps_max: s.metrics?.fps?.max ?? null,
        soc: s.metrics?.temp?.soc_max_c ?? null,
        case_c: s.metrics?.temp?.case_max_c ?? null,
        battery: s.metrics?.temp?.battery_max_c ?? null,
        faults: sessionFaults(s.metrics),
      })),
    [sessions],
  );

  const config: ChartConfig = {
    fps_avg: { label: "Avg FPS", color: "var(--viz-1)" },
    fps_max: { label: "Peak FPS", color: "var(--viz-3)" },
    soc: { label: "SoC °C", color: "var(--viz-1)" },
    case_c: { label: "Case °C", color: "var(--viz-2)" },
    battery: { label: "Battery °C", color: "var(--viz-3)" },
    faults: { label: "Faults", color: "var(--viz-2)" },
  };

  return (
    <ChartCard
      title="Session timeline"
      bodyClassName="gap-3 p-3.5"
      aside={
        <div role="group" aria-label="Session metric" className="inline-flex rounded-md border p-0.5">
          {(
            [
              ["fps", "FPS"],
              ["temp", "Temp"],
              ["faults", "Faults"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
              className={cn(
                "h-7 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                metric === key ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      }
      footer="Oldest to newest on this page. Click a point to open session details."
    >
      <ChartContainer config={config} className="h-52 w-full min-w-0 aspect-auto focus-within:ring-2">
        <ComposedChart
          data={data}
          accessibilityLayer
          aria-label={`Session ${metric} timeline`}
          margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
          onClick={(state) => {
            const idx = Number(state?.activeTooltipIndex);
            if (Number.isInteger(idx) && data[idx]) onSelect(data[idx].id);
          }}
        >
          <CartesianGrid vertical={false} strokeDasharray="3 5" />
          <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
          <YAxis width={36} allowDecimals={false} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
          <ChartTooltip
            isAnimationActive={false}
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
                  return p ? `${p.label} · ${p.device} (${p.runtime})` : "";
                }}
              />
            }
          />
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--viz-1)" stopOpacity={0.22} />
              <stop offset="100%" stopColor="var(--viz-1)" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          {metric === "fps" && (
            <>
              <ReferenceLine y={60} stroke="var(--muted-foreground)" strokeOpacity={0.4} strokeDasharray="4 4" />
              <Area
                type="monotone"
                dataKey="fps_avg"
                stroke="var(--color-fps_avg)"
                strokeWidth={2.5}
                fill={`url(#${gradId})`}
                connectNulls
                dot={{ r: 3, fill: "var(--card)", strokeWidth: 2 }}
                activeDot={{ r: 5 }}
                isAnimationActive={animate}
                animationDuration={450}
                animationEasing="ease-out"
              />
              <Line
                type="monotone"
                dataKey="fps_max"
                stroke="var(--color-fps_max)"
                strokeWidth={2}
                strokeDasharray="4 4"
                connectNulls
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={animate}
                animationDuration={450}
                animationEasing="ease-out"
              />
            </>
          )}
          {metric === "temp" && (
            <>
              <Line type="monotone" dataKey="soc" stroke="var(--color-soc)" strokeWidth={2.5} connectNulls dot={{ r: 2.5 }} isAnimationActive={animate} animationDuration={450} />
              <Line type="monotone" dataKey="case_c" stroke="var(--color-case_c)" strokeWidth={2} connectNulls dot={false} isAnimationActive={animate} animationDuration={450} />
              <Line type="monotone" dataKey="battery" stroke="var(--color-battery)" strokeWidth={2} strokeDasharray="4 4" connectNulls dot={false} isAnimationActive={animate} animationDuration={450} />
            </>
          )}
          {metric === "faults" && (
            <Bar
              dataKey="faults"
              fill="var(--color-faults)"
              maxBarSize={28}
              radius={[4, 4, 0, 0]}
              isAnimationActive={animate}
              animationDuration={450}
              animationEasing="ease-out"
            />
          )}
        </ComposedChart>
      </ChartContainer>
    </ChartCard>
  );
}

function FailedPartsRechart({ stats }: { stats: TelemetryStats }) {
  const animate = !reducedMotion();
  const rows = (stats.top_failed ?? []).slice(0, 8).map((f) => ({
    part: f.part,
    short: f.part.length > 18 ? f.part.slice(0, 17) + "…" : f.part,
    count: f.count,
    devices: f.devices,
  }));
  const config: ChartConfig = { count: { label: "Failures", color: "var(--viz-2)" } };
  return (
    <ChartCard title="Top failed parts" aside="Admin only" bodyClassName="p-3.5">
      {rows.length ? (
        <ChartContainer config={config} className="h-52 w-full min-w-0 aspect-auto">
          <BarChart data={rows} layout="vertical" accessibilityLayer aria-label="Most common failed parts" margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid horizontal={false} strokeDasharray="3 4" />
            <XAxis type="number" allowDecimals={false} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="short" width={112} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
            <ChartTooltip
              isAnimationActive={false}
              cursor={{ fill: "var(--muted)", opacity: 0.4 }}
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                    return p ? `${p.part} (${p.devices} ${p.devices === 1 ? "device" : "devices"})` : "";
                  }}
                />
              }
            />
            <Bar dataKey="count" fill="var(--color-count)" barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={animate} animationDuration={450} animationEasing="ease-out" />
          </BarChart>
        </ChartContainer>
      ) : (
        <p className="grid h-52 place-items-center text-sm text-muted-foreground">No failed parts recorded.</p>
      )}
    </ChartCard>
  );
}

/** Recharts detail view for one expanded session. */
function SessionDetailCharts({ metrics }: { metrics?: ReportMetrics | null }) {
  const gradId = "sdet-" + useId().replace(/[^a-z0-9]/gi, "");
  const animate = !reducedMotion();
  if (!metrics) return <p className="text-xs text-muted-foreground">No telemetry payload attached.</p>;

  const fpsData = (metrics.fps?.samples ?? []).filter((p) => p.v >= 0).sort((a, b) => a.t - b.t);
  const tempData = (metrics.temp?.samples ?? []).sort((a, b) => a.t - b.t);
  const batData = (metrics.battery?.samples ?? []).sort((a, b) => a.t - b.t);

  const fpsConfig: ChartConfig = { v: { label: "FPS", color: "var(--viz-1)" } };
  const tempConfig: ChartConfig = {
    soc: { label: "SoC °C", color: "var(--viz-1)" },
    case: { label: "Case °C", color: "var(--viz-2)" },
    bat: { label: "Battery °C", color: "var(--viz-3)" },
  };
  const batConfig: ChartConfig = { ma: { label: "Discharge mA", color: "var(--viz-3)" } };

  const f = metrics.faults;
  const failed = metrics.failed ?? [];

  return (
    <div className="space-y-3">
      {(fpsData.length > 0 || tempData.length > 0 || batData.length > 0) && (
        <div className="grid gap-3 lg:grid-cols-2">
          {fpsData.length > 0 && (
            <div className="rounded-lg border bg-background p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium">Frame rate</span>
                <span className="text-muted-foreground tabular-nums">
                  Avg {metrics.fps?.avg ?? "–"} · High {metrics.fps?.max ?? "–"} · Min {metrics.fps?.min ?? "–"} FPS
                </span>
              </div>
              <ChartContainer config={fpsConfig} className="h-40 w-full min-w-0 aspect-auto">
                <AreaChart data={fpsData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 4" />
                  <XAxis dataKey="t" tickFormatter={(t: number) => clock(t)} minTickGap={24} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis width={32} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                  <ReferenceLine y={60} stroke="var(--muted-foreground)" strokeOpacity={0.4} strokeDasharray="4 4" />
                  <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, p) => clock(Number(p?.[0]?.payload?.t ?? 0))} />} />
                  <defs>
                    <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--viz-1)" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="var(--viz-1)" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <Area type="monotone" dataKey="v" stroke="var(--color-v)" strokeWidth={2} fill={`url(#${gradId})`} isAnimationActive={animate} animationDuration={400} />
                </AreaChart>
              </ChartContainer>
            </div>
          )}

          {tempData.length > 0 && (
            <div className="rounded-lg border bg-background p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium">Temperature (°C)</span>
                <span className="text-muted-foreground tabular-nums">
                  SoC {metrics.temp?.soc_max_c ?? "–"}° · Case {metrics.temp?.case_max_c ?? "–"}° · Bat {metrics.temp?.battery_max_c ?? "–"}°
                </span>
              </div>
              <ChartContainer config={tempConfig} className="h-40 w-full min-w-0 aspect-auto">
                <LineChart data={tempData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 4" />
                  <XAxis dataKey="t" tickFormatter={(t: number) => clock(t)} minTickGap={24} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis width={32} domain={["dataMin - 2", "dataMax + 2"]} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                  <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, p) => clock(Number(p?.[0]?.payload?.t ?? 0))} />} />
                  <Line type="monotone" dataKey="soc" stroke="var(--color-soc)" strokeWidth={2} dot={false} connectNulls isAnimationActive={animate} animationDuration={400} />
                  <Line type="monotone" dataKey="case" stroke="var(--color-case)" strokeWidth={2} dot={false} connectNulls isAnimationActive={animate} animationDuration={400} />
                  <Line type="monotone" dataKey="bat" stroke="var(--color-bat)" strokeWidth={2} strokeDasharray="4 4" dot={false} connectNulls isAnimationActive={animate} animationDuration={400} />
                </LineChart>
              </ChartContainer>
            </div>
          )}

          {batData.length > 0 && (
            <div className="rounded-lg border bg-background p-3 lg:col-span-2">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium">Battery discharge (mA)</span>
                <span className="text-muted-foreground tabular-nums">Avg {metrics.battery?.discharge_avg_ma ?? "–"} mA</span>
              </div>
              <ChartContainer config={batConfig} className="h-36 w-full min-w-0 aspect-auto">
                <AreaChart data={batData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 4" />
                  <XAxis dataKey="t" tickFormatter={(t: number) => clock(t)} minTickGap={24} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis width={42} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                  <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, p) => clock(Number(p?.[0]?.payload?.t ?? 0))} />} />
                  <Area type="monotone" dataKey="ma" stroke="var(--color-ma)" fill="var(--color-ma)" fillOpacity={0.14} strokeWidth={2} isAnimationActive={animate} animationDuration={400} />
                </AreaChart>
              </ChartContainer>
            </div>
          )}
        </div>
      )}

      {f && sessionFaults(metrics) > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>Panics: <strong className="text-foreground">{f.panics ?? 0}</strong></span>
          <span>Kernel: <strong className="text-foreground">{f.kernel_faults ?? 0}</strong></span>
          <span>Host: <strong className="text-foreground">{f.host_faults ?? 0}</strong></span>
          <span>Jetsam: <strong className="text-foreground">{f.jetsam ?? 0}</strong></span>
          <span>Crashes: <strong className="text-foreground">{f.crashes ?? 0}</strong></span>
        </div>
      )}

      {failed.length > 0 && (
        <ul className="space-y-1 rounded-lg border bg-background p-3 text-xs">
          {failed.slice(0, 8).map((item, idx) => (
            <li key={`${item.part}-${idx}`} className="flex flex-wrap gap-x-2">
              <span className="font-mono font-medium">{item.part}</span>
              <span className="text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Keep the raw build and session settings in the admin-only details. */
function SessionList({
  sessions,
  expanded,
  onToggle,
}: {
  sessions: TelemetrySession[];
  expanded: number | null;
  onToggle: (id: number | null) => void;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-[14px] border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <h3 className="text-sm font-semibold">Recent sessions</h3>
        <span className="text-xs text-muted-foreground tabular-nums">{nf.format(sessions.length)} shown</span>
      </div>
      <ul className="min-w-0 divide-y">
        {sessions.map((s) => {
          const m = s.metrics;
          const faults = sessionFaults(m);
          const samples = (m?.fps?.samples?.length ?? 0) + (m?.temp?.samples?.length ?? 0) + (m?.battery?.samples?.length ?? 0);
          const open = expanded === s.id;
          return (
            <li key={s.id} className="min-w-0 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 transition-colors hover:bg-muted/30">
                <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
                  <div className="font-medium">
                    {s.device_slug ? (
                      <Link to="/device/$slug" params={{ slug: s.device_slug }} className="hover:underline">
                        {phoneReportLabel(s)}
                      </Link>
                    ) : (
                      phoneReportLabel(s)
                    )}
                    <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">#{s.id}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {runtimeLabel(s.runtime_version)} · {runtimeEngineLabel(m?.runtime_engine)} ·{" "}
                    <time dateTime={s.created_at} title={formatDate(s.created_at)}>{relativeTime(s.created_at)}</time>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                  {m?.fps?.avg != null && <span className="font-semibold">{m.fps.avg} avg FPS</span>}
                  {m?.fps?.max != null && <span className="text-muted-foreground">{m.fps.max} high</span>}
                  {m?.temp?.soc_max_c != null && <span className="text-muted-foreground">{m.temp.soc_max_c} °C</span>}
                  {faults > 0 && <span className="text-progress-fg">{faults} {faults === 1 ? "fault" : "faults"}</span>}
                  {m?.duration_s != null && <span className="text-muted-foreground">{Math.round(m.duration_s / 60)} min</span>}
                </div>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => onToggle(open ? null : s.id)}
                  className="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
                >
                  {open ? "Hide" : "Inspect"}
                  <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
                </button>
              </div>
              {open && (
                <div className="space-y-3 border-t bg-muted/20 px-4 py-3.5">
                  <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {s.device_model || phoneReportLabel(s)} · {s.runtime_version || "Version unrecorded"} · App {s.app_version || "unknown"} · {samples} samples
                  </div>
                  <SessionDetailCharts metrics={m} />
                  {s.settings?.length ? (
                    <details className="text-xs">
                      <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">Session settings</summary>
                      <pre className="mt-1.5 overflow-x-auto rounded-lg border bg-background p-2.5 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {s.settings.join("\n")}
                      </pre>
                    </details>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
