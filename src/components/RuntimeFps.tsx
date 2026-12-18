import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { reducedMotion } from "@/components/motion";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { TelemetryStats, TelemetrySummary } from "@/lib/client";
import type { PhoneRuntimeGroup } from "@/lib/reportGroups";
import { runtimeEngineLabel, runtimeLabel } from "@/lib/reportLabels";
import { cn } from "@/lib/utils";

const PALETTE = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "#9862dd", "#cd4588", "#739631", "#149ebd", "#bb8532"];

type Mode = "runtime" | "device" | "engine";
type Metric = "fps_avg" | "fps_max" | "fps_min" | "sessions";

const METRIC_LABELS: Record<Metric, string> = {
  fps_avg: "Average FPS",
  fps_max: "Highest FPS",
  fps_min: "Minimum FPS",
  sessions: "Sessions",
};

const shortLabel = (v: string, max = 14) => (v.length > max ? v.slice(0, max - 1) + "…" : v || "Unknown");
const round1 = (n: number) => Math.round(n * 10) / 10;

interface SeriesItem {
  key: string;
  id: string;
  label: string;
  color: string;
  latest: number | null;
}

export default function RuntimeFps({
  groups,
  engines = [],
  summary = [],
}: {
  groups: PhoneRuntimeGroup[];
  engines?: NonNullable<TelemetryStats["engines"]>;
  summary?: TelemetrySummary[];
}) {
  const [mode, setMode] = useState<Mode>("runtime");
  const [metric, setMetric] = useState<Metric>("fps_avg");
  const [hidden, setHidden] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const animate = !reducedMotion();

  const { data, series, config, ceiling, unit, defaultHidden } = useMemo(() => {
    const isFps = metric !== "sessions";

    if (mode === "engine") {
      // Aggregate per-(runtime_version, engine) from summary so each engine draws a trend line across versions.
      type Bucket = { sessions: number; fpsSum: number; fpsWeight: number; fpsMax: number | null; fpsMin: number | null };
      const byVersion = new Map<string, Map<string, Bucket>>();
      const engineTotals = new Map<string, number>();

      for (const row of summary) {
        if (!row.sessions || !row.runtime_version) continue;
        const eng = String(row.runtime_engine ?? "");
        if (!eng) continue;
        engineTotals.set(eng, (engineTotals.get(eng) ?? 0) + row.sessions);
        if (!byVersion.has(row.runtime_version)) byVersion.set(row.runtime_version, new Map());
        const m = byVersion.get(row.runtime_version)!;
        const cur = m.get(eng) ?? { sessions: 0, fpsSum: 0, fpsWeight: 0, fpsMax: null, fpsMin: null };
        cur.sessions += row.sessions;
        if (row.fps_avg != null) {
          cur.fpsSum += row.fps_avg * row.sessions;
          cur.fpsWeight += row.sessions;
        }
        if (row.fps_max != null) cur.fpsMax = cur.fpsMax == null ? row.fps_max : Math.max(cur.fpsMax, row.fps_max);
        if (row.fps_min != null) cur.fpsMin = cur.fpsMin == null ? row.fps_min : Math.min(cur.fpsMin, row.fps_min);
        m.set(eng, cur);
      }

      const versions = Array.from(byVersion.keys())
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
        .slice(-14);

      if (versions.length >= 2 && engineTotals.size > 0) {
        const engKeys = Array.from(engineTotals.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([k]) => k);
        let high = 0;
        const latestByKey = new Map<string, number | null>();
        const rows = versions.map((v) => {
          const row: Record<string, unknown> = { x: runtimeLabel(v) };
          const map = byVersion.get(v)!;
          engKeys.forEach((eng, i) => {
            const b = map.get(eng);
            let val: number | null = null;
            if (b) {
              if (metric === "sessions") val = b.sessions;
              else if (metric === "fps_avg") val = b.fpsWeight ? round1(b.fpsSum / b.fpsWeight) : null;
              else if (metric === "fps_max") val = b.fpsMax;
              else val = b.fpsMin;
            }
            row[`e${i}`] = val;
            if (val != null) {
              high = Math.max(high, val);
              latestByKey.set(eng, val);
            }
          });
          return row;
        });
        const s: SeriesItem[] = engKeys.map((eng, i) => ({
          key: eng,
          id: `e${i}`,
          label: runtimeEngineLabel(eng),
          color: PALETTE[i % PALETTE.length],
          latest: latestByKey.get(eng) ?? null,
        }));
        const cfg: ChartConfig = Object.fromEntries(s.map((item) => [item.id, { label: item.label, color: item.color }]));
        return {
          data: rows,
          series: s,
          config: cfg,
          ceiling: isFps ? Math.max(60, Math.ceil(high / 30) * 30) : Math.max(1, Math.ceil(high * 1.15)),
          unit: isFps ? "FPS" : "sessions",
          defaultHidden: [] as string[],
        };
      }

      // Fallback when fewer than 2 versions have engine tags: line chart across engines.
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
            { key: "fps_avg", id: "fps_avg", label: "Average FPS", color: PALETTE[0], latest: rows.at(-1)?.fps_avg ?? null },
            { key: "fps_max", id: "fps_max", label: "Highest FPS", color: PALETTE[2], latest: rows.at(-1)?.fps_max ?? null },
            { key: "fps_min", id: "fps_min", label: "Minimum FPS", color: PALETTE[1], latest: rows.at(-1)?.fps_min ?? null },
          ]
        : [{ key: "sessions", id: "sessions", label: "Sessions", color: PALETTE[0], latest: rows.at(-1)?.sessions ?? null }];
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
        defaultHidden: [] as string[],
      };
    }

    const activeGroups = groups.filter((g) => g.sessions > 0 && (metric === "sessions" || g[metric] != null));
    if (mode === "runtime") {
      // X-axis: latest 14 runtime versions; lines: top devices by session count
      const devTotals = new Map<string, { label: string; sessions: number }>();
      const byVersion = new Map<string, Map<string, PhoneRuntimeGroup>>();
      for (const g of activeGroups) {
        const prev = devTotals.get(g.device_key);
        devTotals.set(g.device_key, { label: g.label, sessions: (prev?.sessions ?? 0) + g.sessions });
        if (!byVersion.has(g.runtime_version)) byVersion.set(g.runtime_version, new Map());
        byVersion.get(g.runtime_version)!.set(g.device_key, g);
      }
      const rawSeries = Array.from(devTotals.entries())
        .sort((a, b) => b[1].sessions - a[1].sessions || a[1].label.localeCompare(b[1].label))
        .slice(0, 7);
      const versions = Array.from(byVersion.keys())
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
        .slice(-14);
      let high = 0;
      const latestByKey = new Map<string, number | null>();
      const rows = versions.map((v) => {
        const row: Record<string, unknown> = { x: runtimeLabel(v) };
        const map = byVersion.get(v)!;
        rawSeries.forEach(([key], i) => {
          const val = map.get(key)?.[metric] ?? null;
          row[`s${i}`] = val;
          if (typeof val === "number") {
            high = Math.max(high, val);
            latestByKey.set(key, val);
          }
        });
        return row;
      });
      const s: SeriesItem[] = rawSeries.map(([key, info], i) => ({
        key,
        id: `s${i}`,
        label: info.label,
        color: PALETTE[i % PALETTE.length],
        latest: latestByKey.get(key) ?? null,
      }));
      const cfg: ChartConfig = Object.fromEntries(s.map((item) => [item.id, { label: item.label, color: item.color }]));
      return {
        data: rows,
        series: s,
        config: cfg,
        ceiling: isFps ? Math.max(60, Math.ceil(high / 30) * 30) : Math.max(1, Math.ceil(high * 1.15)),
        unit: isFps ? "FPS" : "sessions",
        defaultHidden: s.slice(4).map((item) => item.key),
      };
    }

    // mode === "device": X-axis: top 8 devices; lines: latest 4 runtime versions
    const verTotals = new Map<string, number>();
    const devTotals = new Map<string, { label: string; sessions: number; best: number }>();
    const byDevice = new Map<string, Map<string, PhoneRuntimeGroup>>();
    for (const g of activeGroups) {
      verTotals.set(g.runtime_version, (verTotals.get(g.runtime_version) ?? 0) + g.sessions);
      const prev = devTotals.get(g.device_key);
      const v = Number(g[metric] ?? 0);
      devTotals.set(g.device_key, {
        label: g.label,
        sessions: (prev?.sessions ?? 0) + g.sessions,
        best: Math.max(prev?.best ?? 0, v),
      });
      if (!byDevice.has(g.device_key)) byDevice.set(g.device_key, new Map());
      byDevice.get(g.device_key)!.set(g.runtime_version, g);
    }
    const verKeys = Array.from(verTotals.keys())
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .slice(-4);
    const topDevices = Array.from(devTotals.entries())
      .sort((a, b) => b[1].sessions - a[1].sessions || a[1].label.localeCompare(b[1].label))
      .slice(0, 8);
    let high = 0;
    const avgByVer = new Map<string, { sum: number; n: number }>();
    const rows = topDevices.map(([devKey, info]) => {
      const row: Record<string, unknown> = { x: info.label };
      const map = byDevice.get(devKey)!;
      verKeys.forEach((v, i) => {
        const val = map.get(v)?.[metric] ?? null;
        row[`v${i}`] = val;
        if (typeof val === "number") {
          high = Math.max(high, val);
          const acc = avgByVer.get(v) ?? { sum: 0, n: 0 };
          acc.sum += val;
          acc.n += 1;
          avgByVer.set(v, acc);
        }
      });
      return row;
    });
    const s: SeriesItem[] = verKeys.map((v, i) => {
      const acc = avgByVer.get(v);
      return {
        key: v,
        id: `v${i}`,
        label: runtimeLabel(v),
        color: PALETTE[i % PALETTE.length],
        latest: acc ? round1(acc.sum / acc.n) : null,
      };
    });
    const cfg: ChartConfig = Object.fromEntries(s.map((item) => [item.id, { label: item.label, color: item.color }]));
    return {
      data: rows,
      series: s,
      config: cfg,
      ceiling: isFps ? Math.max(60, Math.ceil(high / 30) * 30) : Math.max(1, Math.ceil(high * 1.15)),
      unit: isFps ? "FPS" : "sessions",
      defaultHidden: [] as string[],
    };
  }, [groups, engines, summary, mode, metric]);

  const effectiveHidden = touched ? hidden : defaultHidden;
  const visible = series.filter((s) => !effectiveHidden.includes(s.key));

  const toggleSeries = (key: string) => {
    const base = touched ? hidden : defaultHidden;
    setTouched(true);
    setHidden(base.includes(key) ? base.filter((k) => k !== key) : [...base, key]);
  };
  const changeMode = (next: Mode) => {
    setMode(next);
    setTouched(false);
    setHidden([]);
  };

  const hasEngineData = engines.some((e) => e.sessions > 0) || summary.some((r) => r.sessions > 0 && r.runtime_engine);
  const modes: Array<{ key: Mode; label: string }> = [
    { key: "runtime", label: "By runtime" },
    { key: "device", label: "By device" },
    ...(hasEngineData ? [{ key: "engine" as Mode, label: "By engine" }] : []),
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
          <Select value={metric} onValueChange={(v) => { if (v) setMetric(v as Metric); }}>
            <SelectTrigger aria-label="Comparison metric" size="sm" className="h-8 rounded-md border border-input bg-background px-2.5 text-xs">
              <SelectValue>{METRIC_LABELS[metric]}</SelectValue>
            </SelectTrigger>
            <SelectContent className="rounded-lg">
              {(Object.keys(METRIC_LABELS) as Metric[]).map((k) => (
                <SelectItem key={k} value={k} className="rounded-md text-xs">
                  {METRIC_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {!data.length || !series.length ? (
        <p className="px-4 py-8 text-sm text-muted-foreground">No measurements for this selection.</p>
      ) : (
        <div className="flex flex-col gap-3 p-4">
          {series.length > 1 && (
            <div role="group" aria-label="Toggle series" className="flex flex-wrap gap-1.5 text-xs">
              {series.map((s) => {
                const active = !effectiveHidden.includes(s.key);
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={active}
                    disabled={active && visible.length === 1}
                    onClick={() => toggleSeries(s.key)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors enabled:hover:bg-muted/50",
                      active ? "border-border bg-card text-foreground" : "border-transparent bg-muted/30 text-muted-foreground opacity-50 line-through",
                    )}
                  >
                    <span className="h-2 w-0.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                    <span className="max-w-36 truncate font-medium">{s.label}</span>
                    {active && s.latest != null && (
                      <span className="text-muted-foreground tabular-nums">{s.latest}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <ChartContainer config={config} className="h-64 w-full min-w-0 touch-pan-y aspect-auto focus-within:ring-2 sm:h-72">
            <LineChart
              data={data}
              accessibilityLayer
              aria-label={`Performance trend ${mode} ${METRIC_LABELS[metric]}`}
              margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
            >
              <CartesianGrid vertical={false} strokeDasharray="3 5" strokeOpacity={0.35} />
              <XAxis
                dataKey="x"
                tickFormatter={(v: string) => shortLabel(String(v), mode === "device" ? 13 : 10)}
                minTickGap={12}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickMargin={10}
              />
              <YAxis
                width={36}
                domain={[0, ceiling]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
              />
              {metric !== "sessions" && ceiling >= 60 && (
                <ReferenceLine
                  y={60}
                  stroke="var(--muted-foreground)"
                  strokeOpacity={0.35}
                  strokeDasharray="4 4"
                  label={{ value: "60 FPS", position: "insideTopRight", fill: "var(--muted-foreground)", fontSize: 10 }}
                />
              )}
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ stroke: "var(--border)", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={
                  <ChartTooltipContent
                    formatter={(value, name, item) => (
                      <div className="flex w-full items-center justify-between gap-4 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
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
                <Line
                  key={`${mode}-${metric}-${s.id}`}
                  type="monotone"
                  dataKey={s.id}
                  name={s.label}
                  stroke={`var(--color-${s.id})`}
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  connectNulls
                  dot={{ r: 3, strokeWidth: 1.5, fill: "var(--card)" }}
                  activeDot={{ r: 5, strokeWidth: 2, fill: "var(--card)" }}
                  isAnimationActive={animate}
                  animationDuration={450}
                  animationEasing="ease-out"
                />
              ))}
            </LineChart>
          </ChartContainer>
        </div>
      )}
    </div>
  );
}
