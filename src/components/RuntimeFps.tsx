import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis, type MouseHandlerDataParam } from "recharts";
import { NativeSelect } from "@/components/Field";
import { reducedMotion } from "@/components/motion";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import type { PhoneRuntimeGroup } from "@/lib/reportGroups";
import { runtimeLabel } from "@/lib/reportLabels";

const colors = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "#9862dd", "#cd4588", "#739631", "#149ebd", "#bb8532"];
const plots = [
  { key: "fps_avg", title: "Average FPS" },
  { key: "fps_max", title: "Highest FPS" },
] as const;

type Pair = PhoneRuntimeGroup;

function seriesFor(groups: Pair[]) {
  const devices = new Map<string, string>();
  const versions = new Map<string, Map<string, Pair>>();
  let high = 0;
  for (const g of groups) {
    if (!g.sessions) continue;
    if (!versions.has(g.runtime_version)) versions.set(g.runtime_version, new Map());
    versions.get(g.runtime_version)!.set(g.device_key, g);
    if (g.fps_avg == null && g.fps_max == null) continue;
    devices.set(g.device_key, g.label);
    high = Math.max(high, g.fps_avg ?? 0, g.fps_max ?? 0);
  }
  const series = Array.from(devices).sort((a, b) => a[1].localeCompare(b[1], "en", { numeric: true }))
    .map(([key, label], i) => ({ key, label, id: `device${i}`, color: colors[i % colors.length] }));
  const data = Array.from(versions, ([version, pairs]) => ({ version, pairs }))
    .sort((a, b) => a.version.localeCompare(b.version, "en", { numeric: true }));
  const config = Object.fromEntries(series.map((s) => [s.id, { label: s.label, color: s.color }]));
  const ceiling = Math.max(30, Math.ceil(high / 30) * 30);
  return { series, config, data, ceiling };
}

export default function RuntimeFps({ groups }: { groups: Pair[] }) {
  const { series, config, data, ceiling } = useMemo(() => seriesFor(groups), [groups]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [version, setVersion] = useState<string>();
  const visible = series.filter((s) => !hidden.includes(s.key));
  const hasReading = (row: typeof data[number]) => visible.some((s) => {
    const pair = row.pairs.get(s.key);
    return pair?.fps_avg != null || pair?.fps_max != null;
  });
  const selected = data.find((d) => d.version === version) ?? [...data].reverse().find(hasReading) ?? data.at(-1);
  if (!selected || !series.length) {
    return <p className="px-4 py-6 text-sm text-muted-foreground">No FPS readings for this selection.</p>;
  }
  const inspect = ({ activeTooltipIndex }: MouseHandlerDataParam) => {
    if (activeTooltipIndex == null) return;
    const row = data[Number(activeTooltipIndex)];
    if (row) setVersion(row.version);
  };
  const animate = !reducedMotion();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <h3 className="text-sm font-semibold">FPS by runtime</h3>
        <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          Runtime
          <NativeSelect aria-label="Inspect runtime" className="h-8 max-w-48 px-2 text-xs text-foreground tabular-nums pointer-coarse:text-sm"
            value={selected.version} onChange={(e) => setVersion(e.target.value)}>
            {data.map((d) => <option key={d.version} value={d.version}>{runtimeLabel(d.version)}</option>)}
          </NativeSelect>
        </label>
      </div>
      <div role="group" aria-label="Visible devices" className="grid grid-cols-2 gap-1.5 px-3.5 pt-3 sm:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]">
        {series.map((s) => {
          const pair = selected.pairs.get(s.key);
          const active = !hidden.includes(s.key);
          return (
            <button type="button" key={s.key} aria-pressed={active} disabled={active && visible.length === 1}
              onClick={() => { setHidden(active ? [...hidden, s.key] : hidden.filter((k) => k !== s.key)); setVersion(undefined); }}
              className="min-w-0 rounded-lg border px-2 py-1.5 text-left transition-colors enabled:hover:bg-muted/40 aria-[pressed=false]:opacity-50">
              <span className="block truncate border-l-[3px] pl-1.5 text-xs font-medium" style={{ borderColor: active ? s.color : "var(--border)" }}>{s.label}</span>
              <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground tabular-nums">
                {!active ? "Hidden" : pair?.fps_avg == null && pair?.fps_max == null ? "No reading" : <>
                  <span>Avg <strong className="text-foreground">{pair.fps_avg ?? "–"}</strong></span>
                  <span>High <strong className="text-foreground">{pair.fps_max ?? "–"}</strong></span>
                </>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="grid gap-4 p-3.5 sm:grid-cols-2">
        {plots.map(({ key, title }) => (
          <figure key={key} className="min-w-0">
            <figcaption className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</figcaption>
            {data.some((d) => visible.some((s) => d.pairs.get(s.key)?.[key] != null)) ? (
              <ChartContainer config={config} className="h-48 w-full min-w-0 touch-pan-y aspect-auto focus-within:ring-2 sm:h-52">
                <BarChart data={data} accessibilityLayer aria-label={`${title} by device and runtime`} barGap={0} barCategoryGap="10%"
                  margin={{ top: 6, left: 0, right: 8, bottom: 0 }} onMouseMove={inspect} onTouchMove={inspect} onTouchStart={inspect} onClick={inspect}>
                  <CartesianGrid vertical={false} strokeDasharray="3 4" />
                  <XAxis dataKey="version" tickFormatter={(v: string) => v.length > 12 ? v.slice(0, 11) + "…" : v || "Unknown"}
                    minTickGap={12} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickMargin={8} />
                  <YAxis width={36} domain={[0, ceiling]} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} allowDecimals={false} />
                  <ReferenceLine x={selected.version} stroke="var(--muted-foreground)" strokeDasharray="3 3" />
                  <ChartTooltip isAnimationActive={false} cursor={{ fill: "var(--muted)" }} content={() => null} />
                  {visible.map((s) => (
                    <Bar key={s.id} dataKey={(d: typeof data[number]) => d.pairs.get(s.key)?.[key] ?? null}
                      name={s.label} fill={`var(--color-${s.id})`} maxBarSize={44} radius={[3, 3, 0, 0]}
                      isAnimationActive={animate} animationDuration={450} animationEasing="ease-out" />
                  ))}
                </BarChart>
              </ChartContainer>
            ) : <p className="py-4 text-sm text-muted-foreground">No {title.toLowerCase()} readings.</p>}
          </figure>
        ))}
      </div>
    </div>
  );
}
