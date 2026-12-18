import { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Bar, BarChart, XAxis, YAxis } from "recharts";
import { reducedMotion } from "@/components/motion";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { NativeSelect } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { runtimeLabel } from "@/lib/reportLabels";
import type { GroupSelection } from "./ReportsDashboard";
import { ChartCard, count, nf } from "@/components/charts";
import type { TelemetryStats } from "@/lib/client";
import { cn, relativeTime } from "@/lib/utils";

const kinds = {
  apk: { label: "App (APK)", color: "var(--viz-1)" },
  runtime: { label: "Runtime", color: "var(--viz-3)" },
  tool: { label: "Tool", color: "var(--viz-2)" },
  other: { label: "Other", color: "var(--muted-foreground)" },
};
const assets = Object.keys(kinds) as (keyof typeof kinds)[];
const PAGE_SIZE = 8;
const measures = {
  sessions: { label: "Sessions", color: "var(--viz-1)" },
  installs: { label: "Installs", color: "var(--viz-3)" },
  fps_avg: { label: "Average FPS", color: "var(--viz-1)" },
  fps_max: { label: "Highest FPS", color: "var(--viz-1)" },
};
type Measure = keyof typeof measures;
type DistributionProps = {
  stats: TelemetryStats;
  onGroup: (selection: GroupSelection) => void;
  onCompare: () => void;
};
const margin = { top: 0, bottom: 0, left: 0, right: 0 };

function Pages({ label, offset, size, total, change }: {
  label: string; offset: number; size: number; total: number; change: (n: number) => void;
}) {
  if (total <= size) return null;
  const btn = "grid size-8 place-items-center rounded-md border hover:bg-muted disabled:opacity-40";
  return (
    <nav aria-label={label} className="inline-flex items-center gap-2 text-xs tabular-nums">
      {offset + 1}–{Math.min(offset + size, total)} of {total}
      <button type="button" className={btn} aria-label={`Previous ${label}`} disabled={!offset} onClick={() => change(offset - size)}><ChevronLeft className="size-4" /></button>
      <button type="button" className={btn} aria-label={`Next ${label}`} disabled={offset + size >= total} onClick={() => change(offset + size)}><ChevronRight className="size-4" /></button>
    </nav>
  );
}

function DeviceActivity({ stats, onGroup, onCompare }: DistributionProps) {
  const [offset, setOffset] = useState(0);
  const [metric, setMetric] = useState<Measure>("sessions");
  const ranked = (stats.device
    ? stats.groups.map((g) => ({ ...g, key: g.runtime_version, label: runtimeLabel(g.runtime_version) }))
    : [...stats.phones]
  ).sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1) || b.sessions - a.sessions || b.installs - a.installs);
  const rows = ranked.slice(offset, offset + PAGE_SIZE);
  const fps = metric === "fps_avg" || metric === "fps_max";
  const max = Math.max(1, ranked[0]?.[metric] ?? 0);
  const choose = (key: string) => {
    if (stats.device && stats.runtime != null) onCompare();
    else onGroup(stats.device ? { runtime: key } : { device: key });
  };

  return (
    <ChartCard
      title={stats.device ? "Runtime activity" : "Device activity"}
      className="lg:col-span-5 lg:col-start-8 lg:row-span-2 lg:row-start-1"
      bodyClassName="gap-0 p-0"
      aside={
        <NativeSelect
          aria-label="Rank activity by"
          className="h-7 w-auto px-2 text-xs text-foreground pointer-coarse:text-sm"
          value={metric}
          onChange={(e) => { setMetric(e.target.value as Measure); setOffset(0); }}
        >
          {Object.entries(measures).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </NativeSelect>
      }
    >
      {rows.length ? (
        <ol className="divide-y">
          {rows.map((row) => {
            const value = row[metric];
            const sessions = count(row.sessions, "session");
            const installs = count(row.installs, "install");
            const reading = fps ? (value == null ? "No reading" : `${nf.format(value)} FPS`) : metric === "sessions" ? sessions : installs;
            const detail = !row.sessions && row.reports
              ? count(row.reports, "report")
              : fps
                ? installs
                : `${metric === "sessions" ? installs : sessions} · ${row.fps_avg == null ? "No FPS data" : `${nf.format(row.fps_avg)} avg FPS`}`;
            return (
              <li key={row.key} className="min-w-0">
                <button
                  type="button"
                  onClick={() => choose(row.key)}
                  className="flex w-full flex-col gap-1 px-4 py-2 text-left text-sm tabular-nums transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">{row.label}</span>
                    <span className="shrink-0 font-semibold">{reading}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span aria-hidden className={cn("h-1.5 flex-1 overflow-hidden rounded-full bg-muted", value == null && "invisible")}>
                      <span className="block h-full rounded-full transition-[width] duration-500 ease-out" style={{ width: `${(value ?? 0) * 100 / max}%`, background: measures[metric].color }} />
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="p-5 text-sm text-muted-foreground">No uploads for this selection.</p>
      )}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2">
        <Button variant="ghost" size="sm" className="-ml-2 h-8 px-2 text-xs" onClick={onCompare}>Compare performance</Button>
        {ranked.length <= PAGE_SIZE && <span className="text-xs text-muted-foreground">All time</span>}
        <Pages label={stats.device ? "runtimes" : "devices"} offset={offset} size={PAGE_SIZE} total={ranked.length} change={setOffset} />
      </footer>
    </ChartCard>
  );
}

function Downloads({ downloads: dl }: { downloads: TelemetryStats["downloads"] }) {
  const [kind, setKind] = useState<keyof typeof kinds | "total">("total");
  const [order, setOrder] = useState("top");
  const [offset, setOffset] = useState(0);
  const releases = dl.releases.filter((r) => r[kind] > 0);
  if (order === "top") releases.sort((a, b) => b[kind] - a[kind]);
  const rows = releases.slice(offset, offset + 5);
  const totals = { ...dl, other: dl.releases.reduce((n, r) => n + r.other, 0) };
  const visible = kind === "total" ? assets : [kind];
  const animate = !reducedMotion();
  return (
    <ChartCard
      title="Release downloads"
      className="lg:col-span-7"
      bodyClassName="gap-0 p-0"
      aside={
        <div className="flex min-w-0 items-center gap-2">
          <NativeSelect
            aria-label="Asset type"
            className="h-7 w-auto px-2 text-xs text-foreground pointer-coarse:text-sm"
            value={kind}
            onChange={(e) => { setKind(e.target.value as typeof kind); setOffset(0); }}
          >
            <option value="total">All assets</option>
            {assets.map((k) => <option key={k} value={k}>{kinds[k].label}</option>)}
          </NativeSelect>
          <NativeSelect
            aria-label="Release order"
            className="h-7 w-auto px-2 text-xs text-foreground pointer-coarse:text-sm"
            value={order}
            onChange={(e) => { setOrder(e.target.value); setOffset(0); }}
          >
            <option value="top">Most downloaded</option>
            <option value="latest">Newest first</option>
          </NativeSelect>
        </div>
      }
    >
      {dl.releases.length > 0 && (
        <dl className="flex flex-wrap gap-x-4 gap-y-1 border-b bg-muted/20 px-4 py-2 text-xs tabular-nums">
          <div className="flex items-baseline gap-1.5"><dt className="text-muted-foreground">Total</dt><dd className="text-sm font-semibold text-foreground">{nf.format(dl.total)}</dd></div>
          {assets.map((k) => (
            <div key={k} className="flex items-baseline gap-1.5">
              <dt className="border-l-[3px] pl-1.5 text-muted-foreground" style={{ borderColor: kinds[k].color }}>{kinds[k].label}</dt>
              <dd className="text-sm font-semibold text-foreground">{nf.format(totals[k])}</dd>
            </div>
          ))}
        </dl>
      )}
      {rows.length ? (
        <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-sm tabular-nums">
          <div className="min-w-0">
            {rows.map((r) => (
              <div key={r.tag} className="flex h-7 items-center">
                <a href={r.url || undefined} target="_blank" rel="noopener noreferrer" title={r.tag}
                  className="truncate font-mono text-xs font-medium underline-offset-4 hover:underline">{r.tag}</a>
              </div>
            ))}
          </div>
          <ChartContainer config={kinds} className="min-w-0 w-full aspect-auto" style={{ height: `${rows.length * 28}px` }}>
            <BarChart accessibilityLayer aria-label="Downloads by release" layout="vertical" data={rows} margin={margin}>
              <XAxis hide type="number" domain={[0, "dataMax"]} />
              <YAxis hide type="category" dataKey="tag" />
              <ChartTooltip isAnimationActive={false} cursor={false} content={<ChartTooltipContent />} />
              {visible.map((k) => <Bar key={k} stackId="assets" dataKey={k} barSize={10} fill={`var(--color-${k})`}
                radius={visible.length === 1 ? 4 : 0} isAnimationActive={animate} animationDuration={450} animationEasing="ease-out" />)}
            </BarChart>
          </ChartContainer>
          <div>
            {rows.map((r) => <div key={r.tag} className="flex h-7 items-center justify-end text-xs font-semibold">{nf.format(r[kind])}</div>)}
          </div>
        </div>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">{dl.note || "No downloads for this selection."}</p>
      )}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <a href={`https://github.com/${dl.repo}/releases`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
            GitHub releases <ExternalLink className="size-3" aria-hidden />
          </a>
          {dl.fetched_at && <time dateTime={dl.fetched_at} suppressHydrationWarning>Updated {relativeTime(dl.fetched_at)}</time>}
          {dl.note && rows.length > 0 && <span>{dl.note}</span>}
        </div>
        <Pages label="releases" offset={offset} size={5} total={releases.length} change={setOffset} />
      </footer>
    </ChartCard>
  );
}

export default function ReportDistributionCharts(props: DistributionProps) {
  const { stats } = props;
  return <>
    <DeviceActivity key={JSON.stringify([stats.device, stats.runtime])} {...props} />
    <Downloads downloads={stats.downloads} />
  </>;
}
