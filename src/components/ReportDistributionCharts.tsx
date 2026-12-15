import { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Bar, BarChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { nf } from "@/components/charts";
import type { TelemetryStats } from "@/lib/client";
import { relativeTime } from "@/lib/utils";

const kinds = {
  apk: { label: "App (APK)", color: "var(--viz-1)" },
  runtime: { label: "Runtime", color: "var(--viz-3)" },
  tool: { label: "Tool", color: "var(--viz-2)" },
  other: { label: "Other", color: "var(--muted-foreground)" },
};
const assets = Object.keys(kinds) as (keyof typeof kinds)[];
const installs = { installs: { label: "Installs", color: "var(--viz-3)" } };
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

function DeviceInstalls({ stats, select }: { stats: TelemetryStats; select: (key?: string) => void }) {
  const [offset, setOffset] = useState(0);
  const phones = stats.phones.filter((p) => p.installs > 0);
  const rows = phones.slice(offset, offset + 9);
  return (
    <section className="flex min-w-0 flex-col rounded-xl border bg-card">
      <header className="flex min-h-[49px] flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5">
        <h3 className="text-base font-semibold">Installs by device</h3>
        <span className="text-sm tabular-nums text-muted-foreground">{nf.format(stats.totals.installs)} total</span>
      </header>
      {rows.length ? (
        <div className="grid grid-cols-[minmax(0,40%)_minmax(0,1fr)_auto] gap-3 px-4 py-1.5 text-sm tabular-nums">
          <div className="min-w-0">
            {rows.map((p) => (
              <button key={p.key} type="button" title={p.label} aria-pressed={stats.device === p.key}
                aria-label={`${p.label}, ${p.installs} installs`} onClick={() => select(stats.device ? undefined : p.key)}
                className="block h-[var(--report-row)] w-full truncate text-left font-medium underline-offset-4 hover:underline">{p.label}</button>
            ))}
          </div>
          <ChartContainer config={installs} className="min-w-0 w-full aspect-auto" style={{ height: `calc(var(--report-row) * ${rows.length})` }}>
            <BarChart accessibilityLayer aria-label="Installs by device" layout="vertical" data={rows} margin={margin}>
              <XAxis hide type="number" domain={[0, phones[0].installs]} />
              <YAxis hide type="category" dataKey="label" />
              <ChartTooltip isAnimationActive={false} cursor={false} content={<ChartTooltipContent />} />
              <Bar dataKey="installs" fill="var(--color-installs)" background={{fill: "var(--muted)", radius: 4}}
                barSize={13} radius={4} isAnimationActive={false} className="cursor-pointer"
                onClick={(_, i) => select(stats.device ? undefined : rows[i].key)} />
            </BarChart>
          </ChartContainer>
          <div>{rows.map((p) => <div key={p.key} className="flex h-[var(--report-row)] items-center justify-end font-semibold">{nf.format(p.installs)}</div>)}</div>
        </div>
      ) : <p className="p-5 text-muted-foreground">No installs recorded.</p>}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-4 py-1.5 text-xs text-muted-foreground">
        {stats.device ? <button type="button" className="hover:underline" onClick={() => select()}>All devices</button> : <span>All time</span>}
        <Pages label="devices" offset={offset} size={9} total={phones.length} change={setOffset} />
      </footer>
    </section>
  );
}

function Downloads({ downloads: dl }: { downloads: TelemetryStats["downloads"] }) {
  const [kind, setKind] = useState<keyof typeof kinds | "total">("total");
  const [order, setOrder] = useState("top");
  const [offset, setOffset] = useState(0);
  const releases = dl.releases.filter((r) => r[kind] > 0);
  if (order === "top") releases.sort((a, b) => b[kind] - a[kind]);
  const rows = releases.slice(offset, offset + 7);
  const totals = { ...dl, other: dl.releases.reduce((n, r) => n + r.other, 0) };
  const visible = kind === "total" ? assets : [kind];
  return (
    <section className="flex min-w-0 flex-col rounded-xl border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h3 className="text-base font-semibold">Global release downloads</h3>
          <span className="text-sm tabular-nums text-muted-foreground">{dl.releases.length ? `${nf.format(dl.total)} total` : "Unavailable"}</span>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <select aria-label="Asset type" className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm"
            value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setOffset(0); }}>
            <option value="total">All assets</option>
            {assets.map((k) => <option key={k} value={k}>{kinds[k].label}</option>)}
          </select>
          <select aria-label="Release order" className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm"
            value={order} onChange={(e) => { setOrder(e.target.value); setOffset(0); }}>
            <option value="top">Most downloaded</option>
            <option value="latest">Newest first</option>
          </select>
        </div>
      </header>
      {dl.releases.length > 0 && <dl className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2 text-xs tabular-nums">
        {assets.map((k) => (
          <div key={k} className="flex items-baseline gap-1.5">
            <dt className="border-l-[3px] pl-1.5 text-muted-foreground" style={{ borderColor: kinds[k].color }}>{kinds[k].label}</dt>
            <dd className="text-sm font-semibold">{nf.format(totals[k])}</dd>
          </div>
        ))}
      </dl>}
      {rows.length ? (
        <div className="grid grid-cols-[minmax(0,30%)_minmax(0,1fr)_auto] gap-3 px-4 py-1.5 text-sm tabular-nums">
          <div className="min-w-0">{rows.map((r) => (
            <div key={r.tag} className="flex h-[var(--report-row)] items-center">
              <a href={r.url || undefined} target="_blank" rel="noopener noreferrer" title={r.tag}
                className="truncate font-medium underline-offset-4 hover:underline">{r.tag}</a>
            </div>
          ))}</div>
          <ChartContainer config={kinds} className="min-w-0 w-full aspect-auto" style={{ height: `calc(var(--report-row) * ${rows.length})` }}>
            <BarChart accessibilityLayer aria-label="Downloads by release" layout="vertical" data={rows} margin={margin}>
              <XAxis hide type="number" domain={[0, "dataMax"]} />
              <YAxis hide type="category" dataKey="tag" />
              <ChartTooltip isAnimationActive={false} cursor={false} content={<ChartTooltipContent />} />
              {visible.map((k) => <Bar key={k} stackId="assets" dataKey={k} barSize={15} fill={`var(--color-${k})`}
                radius={visible.length === 1 ? 4 : 0} isAnimationActive={false} />)}
            </BarChart>
          </ChartContainer>
          <div>{rows.map((r) => <div key={r.tag} className="flex h-[var(--report-row)] items-center justify-end font-semibold">{nf.format(r[kind])}</div>)}</div>
        </div>
      ) : <p className="p-5 text-muted-foreground">{dl.note || "No downloads for this selection."}</p>}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-4 py-1.5 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <a href={`https://github.com/${dl.repo}/releases`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
            GitHub releases <ExternalLink className="size-3" aria-hidden />
          </a>
          {dl.fetched_at && <time dateTime={dl.fetched_at} suppressHydrationWarning>Updated {relativeTime(dl.fetched_at)}</time>}
          {dl.note && rows.length > 0 && <span>{dl.note}</span>}
        </div>
        <Pages label="releases" offset={offset} size={7} total={releases.length} change={setOffset} />
      </footer>
    </section>
  );
}

export default function ReportDistributionCharts({ stats, select }: { stats: TelemetryStats; select: (key?: string) => void }) {
  return <>
    <Downloads downloads={stats.downloads} />
    <DeviceInstalls key={JSON.stringify([stats.device, stats.runtime])} stats={stats} select={select} />
  </>;
}
