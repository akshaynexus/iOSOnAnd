import { useId, useState, type MouseEvent } from "react";
import type { ReportMetrics } from "@/lib/client";

/** Seconds as the x label of a session chart: 90 -> "1:30", 4000 -> "1:06:40". */
function clock(t: number): string {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * A small line chart (one y axis, 2 px lines, recessive grid): the legend when
 * there is more than one series, labelled y range and x ends, a dot with a
 * hover title on each point when there are few, and a screen-reader summary.
 * x is seconds into the session (xLabel "time") or the n-th report/session
 * (xLabel any other noun).
 */
function SparkChart({
  title,
  unit,
  series,
  maxHint,
  xLabel = "time",
}: {
  title: string;
  unit: string;
  series: Array<{ label: string; color: string; points: Array<{ t: number; v: number }> }>;
  maxHint?: number;
  xLabel?: string;
}) {
  const nonEmpty = series.filter((s) => s.points.length > 0);
  if (nonEmpty.length === 0) return null;

  const allT = nonEmpty.flatMap((s) => s.points.map((p) => p.t));
  const allV = nonEmpty.flatMap((s) => s.points.map((p) => p.v));
  const minT = Math.min(...allT);
  const maxT = Math.max(...allT, minT + 1);
  const minV = Math.min(0, ...allV);
  const maxV = Math.max(maxHint ?? 1, ...allV);
  const spanV = Math.max(1, maxV - minV);
  const w = 420;
  const h = 110;
  const pad = 8;
  const fmtT = (t: number) => (xLabel === "time" ? clock(t) : `#${t}`);
  const toX = (t: number) => pad + ((t - minT) / (maxT - minT)) * (w - pad * 2);
  const toY = (v: number) => h - pad - ((v - minV) / spanV) * (h - pad * 2);

  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium">{title}</span>
        {nonEmpty.length > 1 ? (
          <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
            {nonEmpty.map((s) => (
              <span key={s.label} className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block size-2 rounded-full" style={{ backgroundColor: s.color }} />
                {s.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="flex gap-1.5">
        <div className="flex h-28 flex-col justify-between py-1 text-[11px] leading-none text-muted-foreground tabular-nums" aria-hidden>
          <span>{round(maxV)}</span>
          <span>{round(minV)}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-28 min-w-0 flex-1 overflow-visible" role="img" aria-label={`${title}: ${nonEmpty.map((s) => `${s.label} from ${round(Math.min(...s.points.map((p) => p.v)))} to ${round(Math.max(...s.points.map((p) => p.v)))} ${unit}`).join("; ")}`}>
          <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="currentColor" strokeOpacity="0.15" vectorEffect="non-scaling-stroke" />
          <line x1={pad} y1={pad} x2={w - pad} y2={pad} stroke="currentColor" strokeOpacity="0.1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          {nonEmpty.map((s) => {
            const d = s.points.map((p, i) => `${i === 0 ? "M" : "L"}${toX(p.t).toFixed(1)},${toY(p.v).toFixed(1)}`).join(" ");
            return <path key={s.label} d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
          })}
          {nonEmpty.flatMap((s) =>
                s.points.map((p, i) => (
                  <circle key={`${s.label}-${i}`} cx={toX(p.t)} cy={toY(p.v)} r={s.points.length === 1 ? 3 : 5} fill={s.points.length === 1 ? s.color : "transparent"}>
                    <title>{`${s.label} at ${fmtT(p.t)}: ${round(p.v)} ${unit}`}</title>
                  </circle>
                )),
              )}
        </svg>
      </div>
      <div className="flex justify-between pl-6 text-[11px] text-muted-foreground tabular-nums">
        <span>{fmtT(minT)}</span>
        <span>{xLabel === "time" ? "session time" : xLabel} · {unit}</span>
        <span>{fmtT(maxT)}</span>
      </div>
    </div>
  );
}

type Point = { t: number; v: number };
type Series = { label: string; color: string; points: Point[] };
type TemperatureSample = NonNullable<NonNullable<ReportMetrics["temp"]>["samples"]>[number];

const FPS_GUIDES = [60, 90, 120];
const PLOT_WIDTH = 720;
const PLOT_HEIGHT = 160;
const PLOT_INSET = 5;
const temperatureSensors = [
  { key: "soc", label: "SoC", color: "var(--viz-1)" },
  { key: "case", label: "Case", color: "var(--viz-2)" },
  { key: "bat", label: "Battery", color: "var(--viz-3)" },
] as const;

function timelineX(t: number, duration: number): number {
  return PLOT_INSET + (t / duration) * (PLOT_WIDTH - 2 * PLOT_INSET);
}

function nearestSample<T extends { t: number }>(samples: T[], t: number): T | undefined {
  return samples.reduce<T | undefined>(
    (nearest, sample) => !nearest || Math.abs(sample.t - t) < Math.abs(nearest.t - t) ? sample : nearest,
    undefined,
  );
}

function TimelinePlot({
  title,
  unit,
  ticks,
  series,
  selectedTime,
  duration,
  selectedSeriesTime,
  highlightBelow,
  onInspect,
}: {
  title: string;
  unit: string;
  ticks: number[];
  series: Series[];
  selectedTime: number;
  duration: number;
  selectedSeriesTime?: number;
  highlightBelow?: number;
  onInspect: (time: number) => void;
}) {
  const min = ticks[0];
  const max = ticks[ticks.length - 1];
  const toX = (t: number) => timelineX(t, duration);
  const toY = (v: number) => PLOT_HEIGHT - PLOT_INSET - ((v - min) / (max - min)) * (PLOT_HEIGHT - 2 * PLOT_INSET);
  const inspect = (event: MouseEvent<SVGSVGElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - left) / width) * PLOT_WIDTH;
    onInspect(Math.min(duration, Math.max(0, (x - PLOT_INSET) / (PLOT_WIDTH - 2 * PLOT_INSET) * duration)));
  };

  return (
    <div className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-stretch">
      <div className="relative text-right text-[11px] leading-none text-muted-foreground tabular-nums" aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick} className="absolute right-2 -translate-y-1/2" style={{ top: `${(toY(tick) / PLOT_HEIGHT) * 100}%` }}>
            {round(tick)}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
        preserveAspectRatio="none"
        className={`w-full cursor-crosshair overflow-visible rounded border-x border-border/60 ${highlightBelow == null ? "h-24" : "h-44 sm:h-52"}`}
        role="img"
        aria-label={`${title}, ${min} to ${max} ${unit}`}
        onPointerMove={(event) => { if (event.pointerType === "mouse") inspect(event); }}
        onClick={inspect}
      >
        {highlightBelow != null ? (
          <rect width={PLOT_WIDTH} y={toY(highlightBelow)} height={PLOT_HEIGHT - toY(highlightBelow)} className="fill-progress-soft/80" />
        ) : null}
        {ticks.map((tick) => (
          <line key={tick} x1="0" x2={PLOT_WIDTH} y1={toY(tick)} y2={toY(tick)}
            strokeWidth="1" className={tick === highlightBelow ? "stroke-progress" : "stroke-border"}
            strokeDasharray={tick === highlightBelow ? "4 3" : undefined} vectorEffect="non-scaling-stroke" />
        ))}
        {series.map(({ label, color, points }) => (
          <path key={label} d={points.map((point, i) => `${i ? "L" : "M"}${toX(point.t).toFixed(2)},${toY(point.v).toFixed(2)}`).join(" ")}
            stroke={color} strokeWidth={highlightBelow == null ? 1.6 : 2} fill="none" strokeLinejoin="round"
            vectorEffect="non-scaling-stroke" />
        ))}
        {series.flatMap(({ label, color, points }) => points
          .filter((point) => points.length === 1 || (highlightBelow != null && point.v < highlightBelow))
          .map((point, index) => (
            <line key={`${label}-${index}`} x1={toX(point.t)} x2={toX(point.t)} y1={toY(point.v)} y2={toY(point.v) + 0.01}
              stroke={highlightBelow == null || point.v >= highlightBelow ? color : "var(--progress-fg)"}
              strokeWidth="3.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          )))}
        <line x1={toX(selectedTime)} x2={toX(selectedTime)} y1="0" y2={PLOT_HEIGHT}
          stroke="currentColor" strokeOpacity="0.55" vectorEffect="non-scaling-stroke" />
        {series.map(({ label, color, points }) => {
          const point = points.find((sample) => sample.t === selectedSeriesTime);
          return point ? (
            <line key={label} x1={toX(point.t)} x2={toX(point.t)} y1={toY(point.v)} y2={toY(point.v) + 0.01}
              stroke={color} strokeWidth="8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ) : null;
        })}
      </svg>
    </div>
  );
}

/** FPS and temperatures use the same elapsed-time axis, while each readout keeps its own sample's time. */
function SessionTimeline({
  fps,
  temperatures,
  duration,
}: {
  fps: Point[];
  temperatures: TemperatureSample[];
  duration?: number;
}) {
  const sliderId = useId();
  const guideId = useId();
  const [inspectedTime, setInspectedTime] = useState<number | null>(null);
  const [fpsGuide, setFpsGuide] = useState(60);
  const fpsPoints = fps.filter(({ v }) => v >= 0).sort((a, b) => a.t - b.t);
  const thermalSamples = temperatures.filter((sample) => temperatureSensors.some(({ key }) => sample[key] != null))
    .sort((a, b) => a.t - b.t);
  const times = [...new Set([...fpsPoints, ...thermalSamples].map((sample) => sample.t))].sort((a, b) => a - b);
  if (!times.length) return null;

  const end = Math.max(1, duration ?? 0, times[times.length - 1]);
  const lowest = fpsPoints.reduce<Point | undefined>((min, point) => !min || point.v < min.v ? point : min, undefined);
  const inspected = inspectedTime ?? lowest?.t ?? times[0];
  const frame = nearestSample(fpsPoints, inspected);
  const temperature = nearestSample(thermalSamples, inspected);
  const belowGuide = fpsPoints.filter((point) => point.v < fpsGuide).length;
  const highest = Math.max(fpsGuide, ...fpsPoints.map(({ v }) => v));
  const fpsCeiling = Math.ceil(highest / 30) * 30;
  const fpsTicks = [0, 30, 60, 90, 120].filter((tick) => tick <= fpsCeiling);
  if (fpsCeiling > 120) fpsTicks.push(fpsCeiling);
  const thermalSeries = temperatureSensors.map(({ key, label, color }) => ({
    label,
    color,
    points: thermalSamples.flatMap(({ t, [key]: v }) => v == null ? [] : [{ t, v }]),
  })).filter((sensor) => sensor.points.length);
  const thermalValues = thermalSeries.flatMap(({ points }) => points.map(({ v }) => v));
  const minTemperature = Math.floor(Math.min(20, ...thermalValues) / 10) * 10;
  const maxTemperature = Math.ceil(Math.max(50, ...thermalValues) / 10) * 10;
  const measuredTemperature = temperatureSensors.flatMap(({ key, label, color }) => {
    const value = temperature?.[key];
    return value == null ? [] : [{ label, color, value: round(value) }];
  });
  const inspect = (t: number) => {
    const nearest = times.reduce((a, b) => Math.abs(a - t) <= Math.abs(b - t) ? a : b);
    setInspectedTime(nearest);
  };

  return (
    <figure className="min-w-0 rounded-lg border bg-background p-3 sm:p-4">
      <figcaption className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight">{frame ? "Frame rate over time" : "Temperature over time"}</h3>
          {frame ? (
            <p className="mt-0.5 text-xs text-progress-fg tabular-nums">{belowGuide} of {fpsPoints.length} samples below {fpsGuide} FPS</p>
          ) : null}
        </div>
        {frame ? (
          <label htmlFor={guideId} className="flex items-center gap-2 text-xs text-muted-foreground">
            FPS guide
            <select id={guideId} value={fpsGuide} onChange={(event) => setFpsGuide(Number(event.target.value))}
              className="rounded border bg-background px-2 py-1.5 font-medium text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-brand">
              {FPS_GUIDES.map((value) => <option key={value} value={value}>{value} FPS</option>)}
            </select>
          </label>
        ) : null}
      </figcaption>
      {frame ? (
        <TimelinePlot title="Frame rate" unit="FPS" ticks={fpsTicks} series={[{ label: "FPS", color: "var(--viz-1)", points: fpsPoints }]}
          selectedTime={inspected} selectedSeriesTime={frame.t} duration={end} highlightBelow={fpsGuide} onInspect={inspect} />
      ) : null}
      {thermalSeries.length ? (
        <div className={frame ? "mt-4" : undefined}>
          <p className="mb-2 pl-11 text-xs font-medium text-muted-foreground">Temperature (°C)</p>
          <TimelinePlot title="Temperature" unit="°C" ticks={[minTemperature, (minTemperature + maxTemperature) / 2, maxTemperature]}
            series={thermalSeries} selectedTime={inspected} selectedSeriesTime={temperature?.t} duration={end} onInspect={inspect} />
        </div>
      ) : null}
      <div className="mt-2 flex justify-between pl-11 text-[11px] text-muted-foreground tabular-nums" aria-hidden="true">
        <span>0:00</span><span>Elapsed time</span><span>{clock(end)}</span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-3 text-xs tabular-nums">
        {times.length > 1 ? (
          <label htmlFor={sliderId} className="flex min-w-36 flex-1 items-center gap-3">
            <span className="shrink-0 font-medium">Inspect sample</span>
            <input id={sliderId} type="range" min={0} max={times.length - 1} value={Math.max(0, times.indexOf(inspected))}
              onChange={(event) => setInspectedTime(times[event.currentTarget.valueAsNumber])}
              aria-valuetext={[
                clock(inspected),
                frame && `${round(frame.v)} FPS at ${clock(frame.t)}`,
                temperature && `${measuredTemperature.map(({ label, value }) => `${label} ${value} degrees Celsius`).join(", ")} at ${clock(temperature.t)}`,
              ].filter(Boolean).join(", ")}
              className="w-full min-w-16 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />
          </label>
        ) : null}
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          {frame ? (
            <span><strong className="font-semibold">{round(frame.v)} FPS</strong> <span className="text-muted-foreground">at {clock(frame.t)}</span></span>
          ) : null}
          {temperature ? (
            <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
              {measuredTemperature.map(({ label, color, value }) => (
                <span key={label} className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="h-0.5 w-3 shrink-0" style={{ backgroundColor: color }} />
                  <span>{label} {value}°C</span>
                </span>
              ))}
              <span className="text-muted-foreground">at {clock(temperature.t)}</span>
            </span>
          ) : null}
        </div>
      </div>
    </figure>
  );
}

/** Compact one-line metrics pills for report lists. */
export function TelemetryPills({ metrics, attested }: { metrics?: ReportMetrics | null; attested?: boolean }) {
  const pills: Array<{ text: string; tone?: string }> = [];
  if (attested) pills.push({ text: "Attested", tone: "border-works/40 bg-works-soft text-works-fg" });
  if (metrics?.fps?.avg != null) pills.push({ text: `${metrics.fps.avg} fps` });
  if (metrics?.temp?.soc_max_c != null) pills.push({ text: `SoC ${metrics.temp.soc_max_c}°C` });
  else if (metrics?.temp?.battery_max_c != null) pills.push({ text: `Bat ${metrics.temp.battery_max_c}°C` });
  if (metrics?.battery?.discharge_avg_ma != null) pills.push({ text: `${metrics.battery.discharge_avg_ma} mA` });
  const faultTotal = (metrics?.faults?.panics ?? 0) + (metrics?.faults?.kernel_faults ?? 0) + (metrics?.faults?.host_faults ?? 0);
  if (faultTotal > 0) pills.push({ text: `${faultTotal} fault${faultTotal === 1 ? "" : "s"}`, tone: "border-broken/40 bg-broken-soft text-broken-fg" });
  if (!pills.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {pills.map((p) => (
        <span
          key={p.text}
          className={`inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium tabular-nums ${p.tone ?? "border-border bg-muted text-muted-foreground"}`}
        >
          {p.text}
        </span>
      ))}
    </span>
  );
}

/** Full telemetry card with FPS, temperature, battery discharge charts and fault summary for /reports/$id. */
export function TelemetryCard({ metrics, attested }: { metrics?: ReportMetrics | null; attested?: boolean }) {
  if (!metrics || Object.keys(metrics).length === 0) return null;
  const hostFaultBreakdown = [
    metrics.faults?.host_call_faults != null && `${metrics.faults.host_call_faults} host-call`,
    metrics.faults?.host_thread_faults != null && `${metrics.faults.host_thread_faults} host-thread`,
  ].filter(Boolean).join(" · ");
  const fpsPts = metrics.fps?.samples ?? [];
  const batMaPts = (metrics.battery?.samples ?? []).filter((p) => p.ma != null).map((p) => ({ t: p.t, v: p.ma! }));

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Session telemetry</h2>
        <div className="flex flex-wrap items-center gap-2">
          {metrics.duration_s != null ? <p className="text-xs text-muted-foreground">Session length {clock(metrics.duration_s)}</p> : null}
          <TelemetryPills attested={attested} />
        </div>
      </div>

      <SessionTimeline fps={fpsPts} temperatures={metrics.temp?.samples ?? []} duration={metrics.duration_s} />

      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div className="rounded-md border bg-background p-2.5">
          <div className="text-xs text-muted-foreground">Average FPS</div>
          <div className="text-xl font-semibold tracking-tight tabular-nums">
            {metrics.fps?.avg != null ? round(metrics.fps.avg) : "—"}
          </div>
          {metrics.fps?.min != null || metrics.fps?.max != null ? (
            <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
              {metrics.fps.min != null ? <span>Min {round(metrics.fps.min)}</span> : null}
              {metrics.fps.max != null ? <span>Max {round(metrics.fps.max)}</span> : null}
            </div>
          ) : null}
        </div>
        <div className="rounded-md border bg-background p-2.5">
          <div className="text-xs text-muted-foreground">Peak temperature</div>
          <div className="font-mono font-medium tabular-nums">
            {[
              metrics.temp?.soc_max_c != null && `SoC ${metrics.temp.soc_max_c}°C`,
              metrics.temp?.case_max_c != null && `Case ${metrics.temp.case_max_c}°C`,
              metrics.temp?.battery_max_c != null && `Battery ${metrics.temp.battery_max_c}°C`,
            ].filter(Boolean).join(" · ") || "—"}
          </div>
          {metrics.temp?.peak_level ? <div className="text-xs text-muted-foreground">Thermal: {metrics.temp.peak_level}</div> : null}
        </div>
        <div className="rounded-md border bg-background p-2.5">
          <div className="text-xs text-muted-foreground">Battery discharge</div>
          <div className="font-mono font-medium tabular-nums">
            {metrics.battery?.discharge_avg_ma != null ? `${metrics.battery.discharge_avg_ma} mA avg` : "—"}
          </div>
          {metrics.battery?.discharge_peak_ma != null ? (
            <div className="text-xs text-muted-foreground tabular-nums">Peak {metrics.battery.discharge_peak_ma} mA</div>
          ) : null}
        </div>
        <div className="rounded-md border bg-background p-2.5">
          <div className="text-xs text-muted-foreground">Kernel &amp; host faults</div>
          <div className="font-mono font-medium tabular-nums">
            {metrics.faults ? `${metrics.faults.panics ?? 0} panics · ${metrics.faults.kernel_faults ?? 0} kernel · ${metrics.faults.host_faults ?? 0} host` : "—"}
          </div>
          {hostFaultBreakdown && <div className="text-xs text-muted-foreground tabular-nums">{hostFaultBreakdown}</div>}
          <div className="text-xs text-muted-foreground tabular-nums">
            {metrics.faults ? `${metrics.faults.jetsam ?? 0} jetsam · ${metrics.faults.crashes ?? 0} task deaths` : null}
          </div>
        </div>
      </div>

      {metrics.faults?.exit_reason ? (
        <p className="text-xs text-muted-foreground">
          Session end: <span className="text-foreground">{metrics.faults.exit_reason}</span>
        </p>
      ) : null}
      {metrics.faults?.first_panic ? (
        <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono text-xs">{metrics.faults.first_panic}</pre>
      ) : null}

      {(metrics.worked?.length || metrics.failed?.length) ? (
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          {metrics.worked?.length ? (
            <div className="rounded-md border bg-background p-2.5">
              <div className="mb-1 font-medium text-works-fg">Worked (from log)</div>
              <div className="flex flex-wrap gap-1">
                {metrics.worked.map((w) => (
                  <span key={w} className="rounded border border-works/30 bg-works-soft px-1.5 py-0.5 font-mono text-[11px] text-works-fg">
                    {w}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {metrics.failed?.length ? (
            <div className="rounded-md border bg-background p-2.5">
              <div className="mb-1 font-medium text-broken-fg">Failed / errors (from log)</div>
              <ul className="flex flex-col gap-1">
                {metrics.failed.map((f) => (
                  <li key={`${f.part}:${f.detail}`} className="font-mono text-[11px] break-words">
                    <span className="font-semibold text-broken-fg">{f.part}:</span> {f.detail}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {metrics.config?.length ? (
        <div className="rounded-md border bg-background p-2.5">
          <div className="mb-1 text-xs font-medium">Redacted xnuhost.conf</div>
          <pre className="overflow-x-auto font-mono text-[11px] text-muted-foreground">{metrics.config.join("\n")}</pre>
        </div>
      ) : null}

      <SparkChart title="Battery current" unit="mA" series={[{ label: "Current", color: "var(--viz-1)", points: batMaPts }]} />
    </section>
  );
}

/** Aggregate FPS, temperature, battery discharge, and fault trend charts across multiple reports. */
export function TelemetryTrends({ reports, label = "reports" }: { reports: ReadonlyArray<{ metrics?: ReportMetrics | null }>; label?: string }) {
  // Oldest first along the x-axis.
  const ordered = [...reports].reverse();
  const fpsAvg: Array<{ t: number; v: number }> = [];
  const fpsMin: Array<{ t: number; v: number }> = [];
  const socMax: Array<{ t: number; v: number }> = [];
  const batMax: Array<{ t: number; v: number }> = [];
  const dischargeAvg: Array<{ t: number; v: number }> = [];
  const faults: Array<{ t: number; v: number }> = [];

  ordered.forEach((r, idx) => {
    const m = r.metrics;
    if (!m) return;
    const x = idx + 1;
    if (m.fps?.avg != null) fpsAvg.push({ t: x, v: m.fps.avg });
    if (m.fps?.min != null) fpsMin.push({ t: x, v: m.fps.min });
    if (m.temp?.soc_max_c != null) socMax.push({ t: x, v: m.temp.soc_max_c });
    if (m.temp?.battery_max_c != null) batMax.push({ t: x, v: m.temp.battery_max_c });
    if (m.battery?.discharge_avg_ma != null) dischargeAvg.push({ t: x, v: m.battery.discharge_avg_ma });
    if (m.faults) {
      const f = (m.faults.panics ?? 0) + (m.faults.kernel_faults ?? 0) + (m.faults.host_faults ?? 0);
      faults.push({ t: x, v: f });
    }
  });

  if (!fpsAvg.length && !fpsMin.length && !socMax.length && !batMax.length && !dischargeAvg.length && !faults.length) {
    return null;
  }

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <SparkChart
        xLabel={label}
        title={`Frame rate across ${label}`}
        unit="FPS"
        maxHint={60}
        series={[
          { label: "Average", color: "var(--viz-1)", points: fpsAvg },
          { label: "Minimum", color: "var(--viz-2)", points: fpsMin },
        ]}
      />
      <SparkChart
        xLabel={label}
        title={`Peak temperature across ${label}`}
        unit="°C"
        maxHint={50}
        series={[
          { label: "SoC max", color: "var(--viz-1)", points: socMax },
          { label: "Battery max", color: "var(--viz-2)", points: batMax },
        ]}
      />
      <SparkChart xLabel={label} title={`Battery discharge across ${label}`} unit="mA" maxHint={1000} series={[{ label: "Avg mA", color: "var(--viz-1)", points: dischargeAvg }]} />
      <SparkChart xLabel={label} title={`Kernel & host faults per ${label.replace(/s$/, "")}`} unit="faults" maxHint={3} series={[{ label: "Faults", color: "var(--viz-1)", points: faults }]} />
    </div>
  );
}
