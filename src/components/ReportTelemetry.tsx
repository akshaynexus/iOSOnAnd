import type { ReportMetrics } from "@/lib/client";

function SparkChart({
  title,
  unit,
  series,
  maxHint,
}: {
  title: string;
  unit: string;
  series: Array<{ label: string; color: string; points: Array<{ t: number; v: number }> }>;
  maxHint?: number;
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
  const pad = 10;

  const toX = (t: number) => pad + ((t - minT) / (maxT - minT)) * (w - pad * 2);
  const toY = (v: number) => h - pad - ((v - minV) / spanV) * (h - pad * 2);

  return (
    <div className="flex flex-col gap-1.5 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium">{title}</span>
        <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
          {nonEmpty.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1">
              <span className="inline-block size-2 rounded-full" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
          <span className="tabular-nums">
            max {Math.round(maxV * 10) / 10} {unit}
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-28 w-full overflow-visible" role="img" aria-label={title}>
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="currentColor" strokeOpacity="0.15" />
        <line x1={pad} y1={pad} x2={w - pad} y2={pad} stroke="currentColor" strokeOpacity="0.1" strokeDasharray="3 3" />
        {nonEmpty.map((s) => {
          const d = s.points.map((p, i) => `${i === 0 ? "M" : "L"}${toX(p.t).toFixed(1)},${toY(p.v).toFixed(1)}`).join(" ");
          return <path key={s.label} d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />;
        })}
      </svg>
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>{minT}s</span>
        <span>{maxT}s</span>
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
  const fpsPts = (metrics.fps?.samples ?? []).map((p) => ({ t: p.t, v: p.v }));
  const socPts = (metrics.temp?.samples ?? []).filter((p) => p.soc != null).map((p) => ({ t: p.t, v: p.soc! }));
  const casePts = (metrics.temp?.samples ?? []).filter((p) => p.case != null).map((p) => ({ t: p.t, v: p.case! }));
  const batTempPts = (metrics.temp?.samples ?? []).filter((p) => p.bat != null).map((p) => ({ t: p.t, v: p.bat! }));
  const batMaPts = (metrics.battery?.samples ?? []).filter((p) => p.ma != null).map((p) => ({ t: p.t, v: Math.abs(p.ma!) }));

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Session telemetry</h2>
        <TelemetryPills metrics={metrics} attested={attested} />
      </div>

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
            {metrics.temp?.soc_max_c != null ? `SoC ${metrics.temp.soc_max_c}°C` : "—"}
            {metrics.temp?.battery_max_c != null ? ` · Bat ${metrics.temp.battery_max_c}°C` : ""}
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
            {metrics.faults?.panics ?? 0} panic · {metrics.faults?.kernel_faults ?? 0} kfault · {metrics.faults?.host_faults ?? 0} host
          </div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {metrics.faults?.jetsam ?? 0} jetsam · {metrics.faults?.crashes ?? 0} task deaths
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
        <SparkChart title="FPS history" unit="fps" maxHint={60} series={[{ label: "FPS", color: "#22c55e", points: fpsPts }]} />
        <SparkChart
          title="Temperature history"
          unit="°C"
          maxHint={50}
          series={[
            { label: "SoC", color: "#ef4444", points: socPts },
            { label: "Case", color: "#f97316", points: casePts },
            { label: "Battery", color: "#eab308", points: batTempPts },
          ]}
        />
        <SparkChart title="Battery discharge" unit="mA" maxHint={1000} series={[{ label: "Discharge", color: "#3b82f6", points: batMaPts }]} />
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
      <SparkChart title={`FPS across ${label} (avg)`} unit="fps" maxHint={60} series={[{ label: "Avg FPS", color: "#22c55e", points: fpsAvg }]} />
      <SparkChart
        title={`Peak temperature across ${label}`}
        unit="°C"
        maxHint={50}
        series={[
          { label: "SoC max", color: "#ef4444", points: socMax },
          { label: "Battery max", color: "#eab308", points: batMax },
        ]}
      />
      <SparkChart title={`Battery discharge across ${label}`} unit="mA" maxHint={1000} series={[{ label: "Avg mA", color: "#3b82f6", points: dischargeAvg }]} />
      <SparkChart title={`Kernel & host faults per ${label.replace(/s$/, "")}`} unit="faults" maxHint={3} series={[{ label: "Faults", color: "#f43f5e", points: faults }]} />
    </div>
  );
}

/**
 * The developer view of opt-in session telemetry: per (phone, runtime version)
 * aggregates, then the trend charts over the newest sessions. Nothing when no
 * session was sent.
 */
export function SessionTelemetry({
  sessions,
  summary,
  total,
}: {
  sessions: ReadonlyArray<import("@/lib/client").TelemetrySession>;
  summary: ReadonlyArray<import("@/lib/client").TelemetrySummary>;
  total: number;
}) {
  if (!total) return null;
  const cell = (v: number | null, unit = "") => (v == null ? "—" : `${v}${unit}`);
  return (
    <section aria-labelledby="telemetry-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="telemetry-heading" className="text-base font-semibold">
          Performance telemetry
        </h2>
        <p className="text-sm text-muted-foreground">
          {total} session{total === 1 ? "" : "s"} shared by users who turned on performance telemetry in the OneOS app.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Phone</th>
              <th className="px-3 py-2 font-medium">Runtime</th>
              <th className="px-3 py-2 text-right font-medium">Sessions</th>
              <th className="px-3 py-2 text-right font-medium">Avg FPS</th>
              <th className="px-3 py-2 text-right font-medium">Min FPS</th>
              <th className="px-3 py-2 text-right font-medium">SoC max</th>
              <th className="px-3 py-2 text-right font-medium">Discharge</th>
              <th className="px-3 py-2 text-right font-medium">Faults</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {summary.map((g) => (
              <tr key={`${g.device_slug ?? "?"}-${g.runtime_version}`}>
                <td className="px-3 py-2">{g.device_slug ?? "unknown"}</td>
                <td className="px-3 py-2 font-mono text-xs">{g.runtime_version || "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {g.sessions}
                  {g.devices > 1 ? <span className="text-muted-foreground"> / {g.devices} phones</span> : null}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{cell(g.fps_avg)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{cell(g.fps_min)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{cell(g.soc_max_c, "°C")}</td>
                <td className="px-3 py-2 text-right tabular-nums">{cell(g.discharge_avg_ma, " mA")}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.panics + g.kernel_faults + g.host_faults}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TelemetryTrends reports={sessions} label="sessions" />
    </section>
  );
}
