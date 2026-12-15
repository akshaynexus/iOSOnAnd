import { lazy, Suspense, useMemo, useState } from "react";
import type { ReportMetrics } from "@/lib/client";
import { phoneReportLabel, runtimeLabel } from "@/lib/reportLabels";
import { formatDate } from "@/lib/utils";

const TrendChart = lazy(() => import("./TrendChart"));

type Run = {
  id: number;
  created_at: string;
  device_name?: string | null;
  device_slug: string | null;
  device_model: string;
  runtime_version: string;
  metrics?: ReportMetrics | null;
};
type Line = {
  label: string;
  color: string;
  dash?: number[];
  read: (m: ReportMetrics) => number | null | undefined;
};
type Trend = { title: string; unit: string; lines: Line[] };

const trends: Trend[] = [
  { title: "Peak temperature", unit: "°C", lines: [
    { label: "Case", color: "--viz-2", read: (m) => m.temp?.case_max_c },
    { label: "Battery", color: "--viz-3", dash: [8, 4], read: (m) => m.temp?.battery_max_c },
    { label: "SoC", color: "--viz-1", dash: [3, 3], read: (m) => m.temp?.soc_max_c },
  ] },
  { title: "Frame rate", unit: "FPS", lines: [
    { label: "Average", color: "--viz-1", read: (m) => m.fps?.avg },
    { label: "Highest", color: "--viz-3", dash: [3, 3], read: (m) => m.fps?.max },
    { label: "Minimum", color: "--viz-2", dash: [8, 4], read: (m) => m.fps?.min },
  ] },
  { title: "Battery discharge", unit: "mA", lines: [
    { label: "Average", color: "--viz-3", read: (m) => m.battery?.discharge_avg_ma },
  ] },
  { title: "Faults", unit: "faults", lines: [
    { label: "Panics, kernel and host", color: "--viz-2", read: ({ faults: f }) =>
      f ? (f.panics ?? 0) + (f.kernel_faults ?? 0) + (f.host_faults ?? 0) : null },
  ] },
];

export function TelemetryTrends({ reports, label = "reports", temperatureOnly = false }: {
  reports: readonly Run[];
  label?: "reports" | "sessions";
  temperatureOnly?: boolean;
}) {
  const runs = useMemo(() => [...reports].reverse(), [reports]);
  const [selected, setSelected] = useState(trends[0]);
  const available = trends.filter((t) => t.lines.some((l) => runs.some((r) => r.metrics && Number.isFinite(l.read(r.metrics)))));
  const trend = temperatureOnly ? trends[0] : available.includes(selected) ? selected : available[0];
  if (!trend || !available.includes(trend)) {
    return temperatureOnly ? <p className="text-sm text-muted-foreground">No temperature readings in this range.</p> : null;
  }
  return (
    <div className="min-w-0 space-y-4">
      {!temperatureOnly && available.length > 1 && (
        <div role="group" aria-label="Trend" className="flex flex-wrap gap-1">
          {available.map((t) => (
            <button key={t.title} type="button" aria-pressed={trend === t} onClick={() => setSelected(t)}
              className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground">
              {t.title}
            </button>
          ))}
        </div>
      )}
      <RunPlot key={trend.title + runs[0].id + ":" + runs[runs.length - 1].id} runs={runs} trend={trend} label={label} />
    </div>
  );
}

function RunPlot({ runs, trend, label }: { runs: Run[]; trend: Trend; label: string }) {
  const [index, setIndex] = useState<number | null>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const values = useMemo(() => trend.lines.map((line) => runs.map((r) => {
    const value = r.metrics && line.read(r.metrics);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  })), [runs, trend]);
  const present = values.map((v) => v.some((x) => x != null));
  const latest = runs.reduce((last, _, i) => values.some((v) => v[i] != null) ? i : last, 0);
  const current = index == null || index >= runs.length ? latest : index;
  const run = runs[current];
  const noun = label === "sessions" ? "Session" : "Report";
  const title = `${trend.title} across ${label}`;
  const active = present.filter((hasValue, i) => hasValue && !hidden.includes(i)).length;
  const readout = values.map((v) => v[current] == null ? "No reading" : `${Number(v[current].toFixed(1))} ${trend.unit}`);
  return (
    <figure className="min-w-0 space-y-3">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-base font-semibold">{title}</h4>
        <span className="text-xs text-muted-foreground">Oldest to newest · {trend.unit}</span>
      </figcaption>
      <div className="flex flex-wrap gap-2">
        {trend.lines.map((line, i) => (
          <button type="button" key={line.label} aria-pressed={present[i] && !hidden.includes(i)}
            disabled={!present[i] || (active === 1 && !hidden.includes(i))}
            onClick={() => setHidden(hidden.includes(i) ? hidden.filter((n) => n !== i) : [...hidden, i])}
            className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1 rounded-lg border px-1.5 py-2 sm:px-3 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring enabled:hover:bg-muted aria-[pressed=false]:text-muted-foreground">
            <span className="flex items-center gap-1 text-xs sm:gap-2 sm:text-sm">
              <svg aria-hidden className="w-3 sm:w-5" viewBox="0 0 21 6" width="21" height="6"><path d="M0 3H21" stroke={hidden.includes(i) || !present[i] ? "currentColor" : `var(${line.color})`} strokeWidth="3" strokeDasharray={line.dash?.join(" ")} /></svg>
              {line.label}
            </span>
            <span className="font-semibold tabular-nums">{hidden.includes(i) ? "Hidden" : readout[i]}</span>
          </button>
        ))}
      </div>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-muted" role="status" aria-label="Loading chart" />}>
        <TrendChart title={title} lines={trend.lines} values={values} unit={trend.unit}
          hidden={hidden} current={current} onInspect={setIndex} />
      </Suspense>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums">
        <span className="font-medium [overflow-wrap:anywhere]">{phoneReportLabel(run)} · {runtimeLabel(run.runtime_version)}</span>
        <span className="text-xs text-muted-foreground">{noun} #{run.id} · {formatDate(run.created_at)}</span>
      </div>
      {runs.length > 1 && (
        <div className="flex items-center gap-4">
          <input type="range" min={1} max={runs.length} value={current + 1} onChange={(e) => setIndex(Number(e.target.value) - 1)}
            className="h-6 min-w-0 flex-1 cursor-pointer accent-foreground" aria-label={`Inspect ${label}`}
            aria-valuetext={`${noun} ${current + 1} of ${runs.length}, ${phoneReportLabel(run)}, ${trend.lines.map((l, i) => l.label + " " + readout[i]).join(", ")}`} />
          <span className="text-xs tabular-nums text-muted-foreground">{current + 1} / {runs.length}</span>
        </div>
      )}
    </figure>
  );
}
