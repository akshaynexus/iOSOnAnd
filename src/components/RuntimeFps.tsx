import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { reducedMotion } from "@/components/motion";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { TelemetryStats } from "@/lib/client";
import type { PhoneRuntimeGroup } from "@/lib/reportGroups";
import { runtimeEngineLabel, runtimeLabel } from "@/lib/reportLabels";
import { cn } from "@/lib/utils";

const PALETTE = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "#9862dd", "#cd4588", "#739631", "#149ebd", "#bb8532"];

type Mode = "runtime" | "device" | "engine";
type Metric = "fps_avg" | "fps_max" | "fps_min" | "sessions";

const METRIC_LABELS: Record<Metric, string> = {
  fps_avg: "Avg FPS",
  fps_max: "High FPS",
  fps_min: "Min FPS",
  sessions: "Sessions",
};

const shortLabel = (v: string, max = 14) => (v.length > max ? v.slice(0, max - 1) + "…" : v || "Unknown");

interface SeriesItem {
  key: string;
  id: string;
  label: string;
  color: string;
}

export default function RuntimeFps({
  groups,
  engines = [],
}: {
  groups: PhoneRuntimeGroup[];
  engines?: NonNullable<TelemetryStats["engines"]>;
}) {
  const [mode, setMode] = useState<Mode>("runtime");
  const [metric, setMetric] = useState<Metric>("fps_avg");
  const [hidden, setHidden] = useState<string[]>([]);
  const animate = !reducedMotion();

  const { data, series, config, ceiling, unit } = useMemo(() => {
    const isFps = metric !== "sessions";
    if (mode === "engine") {
      const rows = engines
        .filter((e) => e.sessions > 0)
        .map((e) => ({
          x: runtimeEngineLabel(e.runtime_engine),
          fps_avg: e.fps_avg,
          fps_max: e.fps_max,
          fps_min: e.fps_min,
          sessions: e.sessions,
        }));
      const s: SeriesItem[] = isFps
        ? [
            { key: "fps_avg", id: "fps_avg", label: "Avg FPS", color: PALETTE[0] },
            { key: "fps_max", id: "fps_max", label: "High FPS", color: PALETTE[2] },
            { key: "fps_min", id: "fps_min", label: "Min FPS", color: PALETTE[1] },
          ]
        : [{ key: "sessions", id: "sessions", label: "Sessions", color: PALETTE[0] }];
      const cfg: ChartConfig = Object.fromEntries(s.map((item) => [item.id, { label: item.label, color: item.color }]));
      let high = 0;
      for (const r of rows) {
        for (const item of s) high = Math.max(high, Number((r as Record<string, unknown>)[item.id] ?? 0));
      }
      return {
        data: rows as Array<Record<string, unknown>>,
        series: s,
        config: cfg,
        ceiling: isFps ? Math.max(60, Math.ceil(high / 30) * 30) : Math.max(1, Math.ceil(high * 1.15)),
        unit: isFps ? "FPS" : "sessions",
      };
    }

    const activeGroups = groups.filter((g) => g.sessions > 0 && (metric === "sessions" || g[metric] != null));
    if (mode === "runtime") {
      // X-axis: runtime versions; series: top devices by session count
      const devTotals = new Map<string, { label: string; sessions: number }>();
      const byVersion = new Map<string, Map<string, PhoneRuntimeGroup>>();
      for (const g of activeGroups) {
        const prev = devTotals.get(g.device_key);
        devTotals.set(g.device_key, { label: g.label, sessions: (prev?.sessions ?? 0) + g.sessions });
        if (!byVersion.has(g.runtime_version)) byVersion.set(g.runtime_version, new Map());
        byVersion.get(g.runtime_version)!.set(g.device_key, g);
      }
      const s: SeriesItem[] = Array.from(devTotals.entries())
        .sort((a, b) => b[1].sessions - a[1].sessions || a[1].label.localeCompare(b[1].label))
        .slice(0, 8)
        .map(([key, info], i) => ({ key, id: `s${i}`, label: info.label, color: PALETTE[i % PALETTE.length] }));
      const versions = Array.from(byVersion.keys()).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      let high = 0;
      const rows = versions.map((v) => {
        const row: Record<string, unknown> = { x: runtimeLabel(v) };
        const map = byVersion.get(v)!;
        for (const item of s) {
          const val = map.get(item.key)?.[metric] ?? null;
          row[item.id] = val;
          if (typeof val === "number") high = Math.max(high, val);
        }
        return row;
      });
      const cfg: ChartConfig = Object.fromEntries(s.map((item) => [item.id, { label: item.label, color: item.color }]));
      return {
        data: rows,
        series: s,
        config: cfg,
        ceiling: isFps ? Math.max(60, Math.ceil(high / 30) * 30) : Math.max(1, Math.ceil(high * 1.15)),
        unit: isFps ? "FPS" : "sessions",
      };
    }

    // mode === "device": X-axis: top devices; series: runtime versions
    const verTotals = new Map<string, number>();
    const devTotals = new Map<string, { label: string; sessions: number }>();
    const byDevice = new Map<string, Map<string, PhoneRuntimeGroup>>();
    for (const g of activeGroups) {
      verTotals.set(g.runtime_version, (verTotals.get(g.runtime_version) ?? 0) + g.sessions);
      const prev = devTotals.get(g.device_key);
      devTotals.set(g.device_key, { label: g.label, sessions: (prev?.sessions ?? 0) + g.sessions });
      if (!byDevice.has(g.device_key)) byDevice.set(g.device_key, new Map());
      byDevice.get(g.device_key)!.set(g.runtime_version, g);
    }
    const s: SeriesItem[] = Array.from(verTotals.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en", { numeric: true }))
      .slice(0, 6)
      .sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }))
      .map(([v], i) => ({ key: v, id: `v${i}`, label: runtimeLabel(v), color: PALETTE[i % PALETTE.length] }));
    const topDevices = Array.from(devTotals.entries())
      .sort((a, b) => b[1].sessions - a[1].sessions || a[1].label.localeCompare(b[1].label))
      .slice(0, 8);
    let high = 0;
    const rows = topDevices.map(([devKey, info]) => {
      const row: Record<string, unknown> = { x: info.label };
      const map = byDevice.get(devKey)!;
      for (const item of s) {
        const val = map.get(item.key)?.[metric] ?? null;
        row[item.id] = val;
        if (typeof val === "number") high = Math.max(high, val);
      }
      return row;
    });
    const cfg: ChartConfig = Object.fromEntries(s.map((item) => [item.id, { label: item.label, color: item.color }]));
    return {
      data: rows,
      series: s,
      config: cfg,
      ceiling: isFps ? Math.max(60, Math.ceil(high / 30) * 30) : Math.max(1, Math.ceil(high * 1.15)),
      unit: isFps ? "FPS" : "sessions",
    };
  }, [groups, engines, mode, metric]);

  const visible = series.filter((s) => !hidden.includes(s.key));
  const toggleSeries = (key: string) => {
    setHidden((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };
  const changeMode = (next: Mode) => {
    setMode(next);
    setHidden([]);
  };

  const modes: Array<{ key: Mode; label: string }> = [
    { key: "runtime", label: "By runtime" },
    { key: "device", label: "By device" },
    ...(engines.some((e) => e.sessions > 0) ? [{ key: "engine" as Mode, label: "By engine" }] : []),
  ];

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <h3 className="text-sm font-semibold">Performance comparison</h3>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Comparison axis" className="inline-flex rounded-md border p-0.5">
            {modes.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-pressed={mode === m.key}
                onClick={() => changeMode(m.key)}
                className={cn(
                  "h-7 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  mode === m.key ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Comparison metric" className="inline-flex rounded-md border p-0.5">
            {(Object.keys(METRIC_LABELS) as Metric[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={metric === k}
                onClick={() => setMetric(k)}
                className={cn(
                  "h-7 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  metric === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {METRIC_LABELS[k]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!data.length || !series.length ? (
        <p className="px-4 py-8 text-sm text-muted-foreground">No measurements for this selection.</p>
      ) : (
        <div className="flex flex-col gap-3 p-4">
          {series.length > 1 && (
            <div role="group" aria-label="Toggle series" className="flex flex-wrap gap-1.5">
              {series.map((s) => {
                const active = !hidden.includes(s.key);
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={active}
                    disabled={active && visible.length === 1}
                    onClick={() => toggleSeries(s.key)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors enabled:hover:bg-muted/50",
                      active ? "bg-card text-foreground" : "opacity-50",
                    )}
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                    <span className="max-w-36 truncate">{s.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <ChartContainer config={config} className="h-64 w-full min-w-0 touch-pan-y aspect-auto focus-within:ring-2 sm:h-72">
            <BarChart
              data={data}
              accessibilityLayer
              aria-label={`Performance comparison ${mode} ${METRIC_LABELS[metric]}`}
              barGap={2}
              barCategoryGap="16%"
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid vertical={false} strokeDasharray="3 4" />
              <XAxis
                dataKey="x"
                tickFormatter={(v: string) => shortLabel(String(v))}
                minTickGap={10}
                tick={{ fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
              />
              <YAxis
                width={38}
                domain={[0, ceiling]}
                tick={{ fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
              />
              {metric !== "sessions" && ceiling >= 60 && (
                <ReferenceLine y={60} stroke="var(--muted-foreground)" strokeOpacity={0.45} strokeDasharray="4 4" />
              )}
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                content={
                  <ChartTooltipContent
                    formatter={(value, name, item) => (
                      <div className="flex w-full items-center justify-between gap-4 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="size-2 rounded-[2px]" style={{ backgroundColor: item.color }} />
                          <span className="text-muted-foreground">{name}</span>
                        </span>
                        <strong className="font-semibold text-foreground">
                          {value == null ? "–" : `${value} ${unit}`}
                        </strong>
                      </div>
                    )}
                  />
                }
              />
              {visible.map((s) => (
                <Bar
                  key={`${mode}-${metric}-${s.id}`}
                  dataKey={s.id}
                  name={s.label}
                  fill={`var(--color-${s.id})`}
                  maxBarSize={36}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={animate}
                  animationDuration={450}
                  animationEasing="ease-out"
                />
              ))}
            </BarChart>
          </ChartContainer>
        </div>
      )}
    </div>
  );
}
