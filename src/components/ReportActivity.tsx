import { useId, useState, type ReactNode } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import type { TelemetryStats } from "@/lib/client";
import { NativeSelect } from "@/components/Field";
import { ChartCard, nf } from "@/components/charts";

const metrics = {
  sessions: { label: "Sessions", color: "var(--viz-1)" },
  new_installs: { label: "New installs", color: "var(--viz-3)" },
  reports: { label: "Reports", color: "var(--viz-2)" },
};
const states = {
  reports_open: { label: "Reported", color: "var(--progress)" },
  reports_fixed: { label: "Fixed", color: "var(--works)" },
  reports_closed: { label: "Closed", color: "var(--muted-foreground)" },
  reports_pending: { label: "Pending", color: "var(--viz-1)" },
};
const date = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const dayLabel = (day: string) => date.format(new Date(day + "T00:00:00Z"));
type Metric = keyof typeof metrics;
const series = Object.keys(metrics) as Metric[];
const config = { ...metrics, ...states };
const breakdown = Object.keys(states) as Array<keyof typeof states>;

export default function ReportActivity({ daily, range }: { daily: TelemetryStats["daily"]; range: ReactNode }) {
  const [metric, setMetric] = useState<Metric | "all">("all");
  const gradient = "activity" + useId().replace(/[^a-z0-9]/gi, "");
  const data = daily.map((d) => ({ ...d, reports: d.reports_open + d.reports_fixed + d.reports_closed + d.reports_pending }));
  const total = (key: Metric | keyof typeof states) => data.reduce((sum, d) => sum + d[key], 0);
  const visible = metric === "all" ? series : [metric];
  const legend = metric === "reports" ? breakdown.filter((k) => total(k)) : visible;
  return (
    <ChartCard title="Daily activity" bodyClassName="gap-2 py-2" aside={
      <div className="flex min-w-0 items-center gap-2">
        <NativeSelect className="w-auto px-2 text-sm pointer-coarse:text-sm" aria-label="Activity metric" value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>
          <option value="all">All metrics</option>
          {series.map((key) => <option key={key} value={key}>{metrics[key].label}</option>)}
        </NativeSelect>
        {range}
      </div>
    }>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
        {legend.map((key) => (
          <div className="flex items-center gap-1.5" key={key}>
            <dt className="border-l-[3px] pl-1.5 text-muted-foreground" style={{ borderColor: config[key].color }}>{config[key].label}</dt>
            <dd className="font-semibold">{nf.format(total(key))}</dd>
          </div>
        ))}
      </dl>
      <div className="relative min-h-[clamp(9rem,20vh,18rem)] flex-1">
        {visible.every((k) => total(k) === 0) ? <p className="grid h-full place-items-center text-sm text-muted-foreground">
          No {metric === "all" ? "activity" : metrics[metric].label.toLowerCase()} in this period.
        </p> :
          <ChartContainer config={config} className="absolute inset-0 h-full w-full min-w-0 aspect-auto focus-within:ring-2">
            <ComposedChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
              aria-label={metric === "reports" ? "Daily reports by state" : "Daily activity"} accessibilityLayer>
              <CartesianGrid vertical={false} strokeDasharray="3 5" />
              <XAxis dataKey="day" minTickGap={22} tickFormatter={dayLabel} tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickMargin={9} />
              <YAxis width={32} allowDecimals={false} tick={{ fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} />
              <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, payload) => dayLabel(payload[0].payload.day)} />} />
              <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={metrics[visible[0]].color} stopOpacity={0.22} />
                  <stop offset="100%" stopColor={metrics[visible[0]].color} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              {metric === "reports" ? breakdown.map((key) => (
                <Bar key={key} stackId="state" dataKey={key} maxBarSize={36} fill={states[key].color} isAnimationActive={false} />
              )) : visible.map((key, i) => (
                <Area key={key} type="monotone" dataKey={key} stroke={metrics[key].color} strokeWidth={i ? 2 : 2.5}
                  fill={i ? "none" : `url(#${gradient})`} fillOpacity={1} dot={data.length <= 7 ? { r: 3, strokeWidth: 2, fill: "var(--card)" } : false}
                  activeDot={{ r: 5 }} isAnimationActive={false} />
              ))}
            </ComposedChart>
          </ChartContainer>}
      </div>
    </ChartCard>
  );
}
