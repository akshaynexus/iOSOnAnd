// This view mounts only for signed-in admins on the Sessions tab of /reports.
// Fetch private data with the browser session, outside the public SSR loader.
import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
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
import { nf } from "@/components/charts";
import type { GroupSelection } from "@/components/ReportsDashboard";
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
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [pane, setPane] = useState<"inspector" | "trends">("inspector");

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
    listTelemetry({ device, runtime, limit: PAGE, offset })
      .then((r) => {
        if (!live) return;
        setPage(r);
        setSelectedId(r.sessions[0]?.id ?? null);
      })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [device, runtime, offset]);

  if (failed) return <p role="alert" className="text-sm text-muted-foreground">Could not load sessions.</p>;
  if (!page) return <div role="status" aria-label="Loading sessions" className="h-96 animate-pulse rounded-lg bg-muted" />;
  if (!page.sessions.length) {
    return <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">No sessions recorded.</p>;
  }

  const selected = page.sessions.find((s) => s.id === selectedId) ?? page.sessions[0];
  const from = offset + 1;
  const to = Math.min(page.total, offset + page.sessions.length);

  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-12">
      {/* Left rail: dense scrollable session stream */}
      <aside className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card lg:col-span-4 lg:max-h-[calc(100vh-11.5rem)]">
        <div className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-semibold">Sessions</h2>
            <span className="text-xs text-muted-foreground tabular-nums">{nf.format(page.total)}</span>
          </div>
          <div role="group" aria-label="Session view" className="inline-flex rounded-md border p-0.5">
            {(
              [
                ["inspector", "Inspect"],
                ["trends", "Trends"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={pane === k}
                onClick={() => setPane(k)}
                className={cn(
                  "h-6 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  pane === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <ul className="min-w-0 flex-1 divide-y overflow-y-auto">
          {page.sessions.map((s) => {
            const m = s.metrics;
            const faults = sessionFaults(m);
            const active = pane === "inspector" && selected?.id === s.id;
            const temp = m?.temp?.soc_max_c ?? m?.temp?.case_max_c ?? m?.temp?.battery_max_c;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => { setSelectedId(s.id); setPane("inspector"); }}
                  className={cn(
                    "flex w-full flex-col gap-1 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset",
                    active && "bg-muted/60",
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-medium">{phoneReportLabel(s)}</span>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">
                      {m?.fps?.avg != null ? `${m.fps.avg} FPS` : "–"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                    <span className="truncate">
                      {runtimeLabel(s.runtime_version)} · {runtimeEngineLabel(m?.runtime_engine)}
                    </span>
                    <span className="shrink-0 flex items-center gap-2">
                      {temp != null && <span>{temp}°C</span>}
                      {faults > 0 && <span className="text-progress-fg">{faults}f</span>}
                      <time dateTime={s.created_at} title={formatDate(s.created_at)}>{relativeTime(s.created_at)}</time>
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        {page.total > PAGE && (
          <div className="flex items-center justify-between gap-2 border-t px-3.5 py-2 text-xs text-muted-foreground tabular-nums">
            <span>{nf.format(from)}–{nf.format(to)} of {nf.format(page.total)}</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
                className="h-7 rounded border px-2 text-xs hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={offset + PAGE >= page.total}
                onClick={() => setOffset(offset + PAGE)}
                className="h-7 rounded border px-2 text-xs hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* Right pane: Session Inspector or Batch Trends */}
      <section className="min-w-0 overflow-hidden rounded-lg border bg-card lg:col-span-8">
        {pane === "trends" ? (
          <BatchTrendsPane
            sessions={page.sessions}
            stats={stats}
            onSelectSession={(id) => { setSelectedId(id); setPane("inspector"); }}
          />
        ) : (
          <SessionInspector session={selected} />
        )}
      </section>
    </div>
  );
}

function SessionInspector({ session: s }: { session: TelemetrySession }) {
  const gradId = "sdet-" + useId().replace(/[^a-z0-9]/gi, "");
  const animate = !reducedMotion();
  const m = s.metrics;
  const faults = sessionFaults(m);

  const fpsData = useMemo(
    () => (m?.fps?.samples ?? []).filter((p) => p.v >= 0).sort((a, b) => a.t - b.t),
    [m],
  );
  const tempData = useMemo(
    () => (m?.temp?.samples ?? []).sort((a, b) => a.t - b.t),
    [m],
  );
  const batData = useMemo(
    () => (m?.battery?.samples ?? []).sort((a, b) => a.t - b.t),
    [m],
  );

  const fpsConfig: ChartConfig = { v: { label: "FPS", color: "var(--viz-1)" } };
  const tempConfig: ChartConfig = {
    soc: { label: "SoC °C", color: "var(--viz-1)" },
    case: { label: "Case °C", color: "var(--viz-2)" },
    bat: { label: "Battery °C", color: "var(--viz-3)" },
  };
  const batConfig: ChartConfig = { ma: { label: "Discharge mA", color: "var(--viz-3)" } };

  const peakTemp = m?.temp?.soc_max_c ?? m?.temp?.case_max_c ?? m?.temp?.battery_max_c;
  const f = m?.faults;
  const failed = m?.failed ?? [];

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">
            {s.device_slug ? (
              <Link to="/device/$slug" params={{ slug: s.device_slug }} className="hover:underline">
                {phoneReportLabel(s)}
              </Link>
            ) : (
              phoneReportLabel(s)
            )}
            <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">#{s.id}</span>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {runtimeLabel(s.runtime_version)} · {runtimeEngineLabel(m?.runtime_engine)} · App {s.app_version || "unknown"}
            {m?.duration_s != null ? ` · ${Math.round(m.duration_s / 60)} min` : ""}
          </p>
        </div>
        <time dateTime={s.created_at} title={formatDate(s.created_at)} className="text-xs text-muted-foreground tabular-nums">
          {formatDate(s.created_at)}
        </time>
      </div>

      {/* Inline hairline metric bar */}
      <dl className="grid grid-cols-2 gap-px border-b bg-border sm:grid-cols-4 tabular-nums">
        <div className="bg-card px-4 py-2.5">
          <dt className="text-xs text-muted-foreground">Frame rate</dt>
          <dd className="mt-0.5 text-base font-semibold">{m?.fps?.avg != null ? `${m.fps.avg} FPS` : "–"}</dd>
          <dd className="text-xs text-muted-foreground">
            {m?.fps?.max != null || m?.fps?.min != null ? `${m.fps.min ?? "–"}–${m.fps.max ?? "–"} range` : "No samples"}
          </dd>
        </div>
        <div className="bg-card px-4 py-2.5">
          <dt className="text-xs text-muted-foreground">Peak temp</dt>
          <dd className="mt-0.5 text-base font-semibold">{peakTemp != null ? `${peakTemp} °C` : "–"}</dd>
          <dd className="text-xs text-muted-foreground">
            SoC {m?.temp?.soc_max_c ?? "–"}° · Case {m?.temp?.case_max_c ?? "–"}°
          </dd>
        </div>
        <div className="bg-card px-4 py-2.5">
          <dt className="text-xs text-muted-foreground">Discharge</dt>
          <dd className="mt-0.5 text-base font-semibold">
            {m?.battery?.discharge_avg_ma != null ? `${m.battery.discharge_avg_ma} mA` : "–"}
          </dd>
          <dd className="text-xs text-muted-foreground">{batData.length ? `${batData.length} samples` : "No samples"}</dd>
        </div>
        <div className="bg-card px-4 py-2.5">
          <dt className="text-xs text-muted-foreground">Faults</dt>
          <dd className={cn("mt-0.5 text-base font-semibold", faults > 0 && "text-progress-fg")}>{faults}</dd>
          <dd className="text-xs text-muted-foreground">
            {f ? `${f.panics ?? 0}p · ${f.kernel_faults ?? 0}k · ${f.crashes ?? 0}c` : "None recorded"}
          </dd>
        </div>
      </dl>

      <div className="space-y-4 p-4">
        {!m ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No telemetry samples attached to this session.</p>
        ) : (
          <>
            {fpsData.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium">Frame rate over time</span>
                  <span className="text-muted-foreground tabular-nums">{fpsData.length} samples</span>
                </div>
                <ChartContainer config={fpsConfig} className="h-44 w-full min-w-0 aspect-auto">
                  <AreaChart data={fpsData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} strokeDasharray="3 5" strokeOpacity={0.5} />
                    <XAxis dataKey="t" tickFormatter={(t: number) => clock(t)} minTickGap={28} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                    <YAxis width={34} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                    <ReferenceLine y={60} stroke="var(--muted-foreground)" strokeOpacity={0.35} strokeDasharray="4 4" />
                    <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, p) => clock(Number(p?.[0]?.payload?.t ?? 0))} />} />
                    <defs>
                      <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--viz-1)" stopOpacity={0.2} />
                        <stop offset="100%" stopColor="var(--viz-1)" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <Area type="monotone" dataKey="v" stroke="var(--color-v)" strokeWidth={2} fill={`url(#${gradId})`} isAnimationActive={animate} animationDuration={400} />
                  </AreaChart>
                </ChartContainer>
              </div>
            )}

            {(tempData.length > 0 || batData.length > 0) && (
              <div className={cn("grid gap-4", tempData.length > 0 && batData.length > 0 && "md:grid-cols-2")}>
                {tempData.length > 0 && (
                  <div className="min-w-0">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium">Temperature (°C)</span>
                      <span className="text-muted-foreground tabular-nums">{tempData.length} samples</span>
                    </div>
                    <ChartContainer config={tempConfig} className="h-40 w-full min-w-0 aspect-auto">
                      <LineChart data={tempData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid vertical={false} strokeDasharray="3 5" strokeOpacity={0.5} />
                        <XAxis dataKey="t" tickFormatter={(t: number) => clock(t)} minTickGap={28} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                        <YAxis width={34} domain={["dataMin - 2", "dataMax + 2"]} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                        <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, p) => clock(Number(p?.[0]?.payload?.t ?? 0))} />} />
                        <Line type="monotone" dataKey="soc" stroke="var(--color-soc)" strokeWidth={2} dot={false} connectNulls isAnimationActive={animate} animationDuration={400} />
                        <Line type="monotone" dataKey="case" stroke="var(--color-case)" strokeWidth={2} dot={false} connectNulls isAnimationActive={animate} animationDuration={400} />
                        <Line type="monotone" dataKey="bat" stroke="var(--color-bat)" strokeWidth={2} strokeDasharray="4 4" dot={false} connectNulls isAnimationActive={animate} animationDuration={400} />
                      </LineChart>
                    </ChartContainer>
                  </div>
                )}

                {batData.length > 0 && (
                  <div className="min-w-0">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium">Battery discharge (mA)</span>
                      <span className="text-muted-foreground tabular-nums">{batData.length} samples</span>
                    </div>
                    <ChartContainer config={batConfig} className="h-40 w-full min-w-0 aspect-auto">
                      <AreaChart data={batData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid vertical={false} strokeDasharray="3 5" strokeOpacity={0.5} />
                        <XAxis dataKey="t" tickFormatter={(t: number) => clock(t)} minTickGap={28} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                        <YAxis width={42} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                        <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, p) => clock(Number(p?.[0]?.payload?.t ?? 0))} />} />
                        <Area type="monotone" dataKey="ma" stroke="var(--color-ma)" fill="var(--color-ma)" fillOpacity={0.14} strokeWidth={2} isAnimationActive={animate} animationDuration={400} />
                      </AreaChart>
                    </ChartContainer>
                  </div>
                )}
              </div>
            )}

            {!fpsData.length && !tempData.length && !batData.length && (
              <p className="py-4 text-sm text-muted-foreground">Summary metrics only; no time-series samples were uploaded for this session.</p>
            )}

            {failed.length > 0 && (
              <div className="space-y-1.5 border-t pt-3">
                <h4 className="text-xs font-medium text-muted-foreground">Failed parts</h4>
                <ul className="space-y-1 text-xs">
                  {failed.slice(0, 8).map((item, idx) => (
                    <li key={`${item.part}-${idx}`} className="flex flex-wrap gap-x-2">
                      <span className="font-mono font-medium">{item.part}</span>
                      <span className="text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {s.settings?.length ? (
          <details className="border-t pt-3 text-xs">
            <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
              Session settings ({s.settings.length})
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto rounded-md border bg-muted/20 p-2.5 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
              {s.settings.join("\n")}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}

type OverviewMetric = "fps" | "temp" | "faults";

function BatchTrendsPane({
  sessions,
  stats,
  onSelectSession,
}: {
  sessions: TelemetrySession[];
  stats: TelemetryStats | null;
  onSelectSession: (id: number) => void;
}) {
  const [metric, setMetric] = useState<OverviewMetric>("fps");
  const gradId = "bsess-" + useId().replace(/[^a-z0-9]/gi, "");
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

  const failedRows = useMemo(
    () =>
      (stats?.top_failed ?? []).slice(0, 7).map((f) => ({
        part: f.part,
        short: f.part.length > 20 ? f.part.slice(0, 19) + "…" : f.part,
        count: f.count,
        devices: f.devices,
      })),
    [stats],
  );

  const timelineConfig: ChartConfig = {
    fps_avg: { label: "Avg FPS", color: "var(--viz-1)" },
    fps_max: { label: "Peak FPS", color: "var(--viz-3)" },
    soc: { label: "SoC °C", color: "var(--viz-1)" },
    case_c: { label: "Case °C", color: "var(--viz-2)" },
    battery: { label: "Battery °C", color: "var(--viz-3)" },
    faults: { label: "Faults", color: "var(--viz-2)" },
  };
  const failedConfig: ChartConfig = { count: { label: "Failures", color: "var(--viz-2)" } };

  return (
    <div className="divide-y">
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Session timeline</h3>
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
        </div>
        <ChartContainer config={timelineConfig} className="h-52 w-full min-w-0 aspect-auto">
          <ComposedChart
            data={data}
            accessibilityLayer
            aria-label={`Session ${metric} timeline`}
            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            onClick={(state) => {
              const idx = Number(state?.activeTooltipIndex);
              if (Number.isInteger(idx) && data[idx]) onSelectSession(data[idx].id);
            }}
          >
            <CartesianGrid vertical={false} strokeDasharray="3 5" strokeOpacity={0.5} />
            <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
            <YAxis width={34} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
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
                <stop offset="0%" stopColor="var(--viz-1)" stopOpacity={0.2} />
                <stop offset="100%" stopColor="var(--viz-1)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            {metric === "fps" && (
              <>
                <ReferenceLine y={60} stroke="var(--muted-foreground)" strokeOpacity={0.35} strokeDasharray="4 4" />
                <Area type="monotone" dataKey="fps_avg" stroke="var(--color-fps_avg)" strokeWidth={2} fill={`url(#${gradId})`} connectNulls dot={{ r: 3, fill: "var(--card)" }} isAnimationActive={animate} animationDuration={450} />
                <Line type="monotone" dataKey="fps_max" stroke="var(--color-fps_max)" strokeWidth={1.75} strokeDasharray="4 4" connectNulls dot={false} isAnimationActive={animate} animationDuration={450} />
              </>
            )}
            {metric === "temp" && (
              <>
                <Line type="monotone" dataKey="soc" stroke="var(--color-soc)" strokeWidth={2} connectNulls dot={{ r: 2.5 }} isAnimationActive={animate} animationDuration={450} />
                <Line type="monotone" dataKey="case_c" stroke="var(--color-case_c)" strokeWidth={2} connectNulls dot={false} isAnimationActive={animate} animationDuration={450} />
                <Line type="monotone" dataKey="battery" stroke="var(--color-battery)" strokeWidth={2} strokeDasharray="4 4" connectNulls dot={false} isAnimationActive={animate} animationDuration={450} />
              </>
            )}
            {metric === "faults" && (
              <Bar dataKey="faults" fill="var(--color-faults)" maxBarSize={28} radius={[3, 3, 0, 0]} isAnimationActive={animate} animationDuration={450} />
            )}
          </ComposedChart>
        </ChartContainer>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Top failed parts</h3>
          <span className="text-xs text-muted-foreground">Click any session on the left to inspect</span>
        </div>
        {failedRows.length ? (
          <ChartContainer config={failedConfig} className="h-44 w-full min-w-0 aspect-auto">
            <BarChart data={failedRows} layout="vertical" accessibilityLayer aria-label="Most common failed parts" margin={{ top: 2, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid horizontal={false} strokeDasharray="3 5" strokeOpacity={0.5} />
              <XAxis type="number" allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey="short" width={128} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: "var(--muted)", opacity: 0.35 }}
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, payload) => {
                      const p = payload?.[0]?.payload as (typeof failedRows)[number] | undefined;
                      return p ? `${p.part} (${p.devices} ${p.devices === 1 ? "device" : "devices"})` : "";
                    }}
                  />
                }
              />
              <Bar dataKey="count" fill="var(--color-count)" barSize={14} radius={[0, 3, 3, 0]} isAnimationActive={animate} animationDuration={450} />
            </BarChart>
          </ChartContainer>
        ) : (
          <p className="py-4 text-sm text-muted-foreground">No failed parts recorded.</p>
        )}
      </div>
    </div>
  );
}
