import type { ReportMetrics } from "@/lib/client";

/** Seconds as the x label of a session chart: 90 -> "1:30", 4000 -> "1:06:40". */
function clock(t: number): string {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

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
  const round = (v: number) => Math.round(v * 10) / 10;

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
  const socPts = (metrics.temp?.samples ?? []).filter((p) => p.soc != null).map((p) => ({ t: p.t, v: p.soc! }));
  const casePts = (metrics.temp?.samples ?? []).filter((p) => p.case != null).map((p) => ({ t: p.t, v: p.case! }));
  const batTempPts = (metrics.temp?.samples ?? []).filter((p) => p.bat != null).map((p) => ({ t: p.t, v: p.bat! }));
  const batMaPts = (metrics.battery?.samples ?? []).filter((p) => p.ma != null).map((p) => ({ t: p.t, v: p.ma! }));

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Session telemetry</h2>
        <TelemetryPills metrics={metrics} attested={attested} />
      </div>

      {metrics.duration_s != null ? <p className="text-sm text-muted-foreground">Session length {clock(metrics.duration_s)}</p> : null}
      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div className="rounded-md border bg-background p-2.5">
          <div className="text-xs text-muted-foreground">FPS (avg / min–max)</div>
          <div className="font-mono font-medium tabular-nums">
            {metrics.fps?.avg != null ? `${metrics.fps.avg}` : "—"}
            {metrics.fps?.min != null && metrics.fps?.max != null ? ` (${metrics.fps.min}–${metrics.fps.max})` : ""}
          </div>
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

      <div className="grid gap-3 md:grid-cols-2">
        <SparkChart title="FPS history" unit="fps" maxHint={60} series={[{ label: "FPS", color: "var(--viz-1)", points: fpsPts }]} />
        <SparkChart
          title="Temperature history"
          unit="°C"
          maxHint={50}
          series={[
            { label: "SoC", color: "var(--viz-1)", points: socPts },
            { label: "Case", color: "var(--viz-2)", points: casePts },
            { label: "Battery", color: "var(--viz-3)", points: batTempPts },
          ]}
        />
        <SparkChart title="Battery current" unit="mA" series={[{ label: "Current", color: "var(--viz-1)", points: batMaPts }]} />
      </div>
    </section>
  );
}

/** Aggregate FPS, temperature, battery discharge, and fault trend charts across multiple reports. */
export function TelemetryTrends({ reports, label = "reports" }: { reports: ReadonlyArray<{ metrics?: ReportMetrics | null }>; label?: string }) {
  // Oldest first along the x-axis.
  const ordered = [...reports].reverse();
  const fpsAvg: Array<{ t: number; v: number }> = [];
  const socMax: Array<{ t: number; v: number }> = [];
  const batMax: Array<{ t: number; v: number }> = [];
  const dischargeAvg: Array<{ t: number; v: number }> = [];
  const faults: Array<{ t: number; v: number }> = [];

  ordered.forEach((r, idx) => {
    const m = r.metrics;
    if (!m) return;
    const x = idx + 1;
    if (m.fps?.avg != null) fpsAvg.push({ t: x, v: m.fps.avg });
    if (m.temp?.soc_max_c != null) socMax.push({ t: x, v: m.temp.soc_max_c });
    if (m.temp?.battery_max_c != null) batMax.push({ t: x, v: m.temp.battery_max_c });
    if (m.battery?.discharge_avg_ma != null) dischargeAvg.push({ t: x, v: m.battery.discharge_avg_ma });
    if (m.faults) {
      const f = (m.faults.panics ?? 0) + (m.faults.kernel_faults ?? 0) + (m.faults.host_faults ?? 0);
      faults.push({ t: x, v: f });
    }
  });

  if (!fpsAvg.length && !socMax.length && !batMax.length && !dischargeAvg.length && !faults.length) {
    return null;
  }

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <SparkChart xLabel={label} title={`FPS across ${label} (avg)`} unit="fps" maxHint={60} series={[{ label: "Avg FPS", color: "var(--viz-1)", points: fpsAvg }]} />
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
