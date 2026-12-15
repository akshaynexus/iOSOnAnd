import { useId, useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import type { TelemetryStats } from "@/lib/client";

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

export default function ReportActivity({ daily, range }: { daily: TelemetryStats["daily"]; range: ReactNode }) {
  const [metric, setMetric] = useState<keyof typeof metrics>("sessions");
  const gradient = "activity" + useId().replace(/[^a-z0-9]/gi, "");
  const data = daily.map((d) => ({ ...d, reports: d.reports_open + d.reports_fixed + d.reports_closed + d.reports_pending }));
  const total = (key: keyof typeof metrics) => data.reduce((sum, d) => sum + d[key], 0);
  const axes = (
    <>
      <CartesianGrid vertical={false} strokeDasharray="3 4" />
      <XAxis dataKey="day" minTickGap={28} tickFormatter={dayLabel} tickLine={false} axisLine={false} tickMargin={10} />
      <YAxis width={32} allowDecimals={false} axisLine={false} tickLine={false} />
      <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(_, payload) => dayLabel(payload[0].payload.day)} />} />
    </>
  );
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5">
        <h3 className="text-base font-semibold">Daily activity</h3>
        <div className="flex min-w-0 items-center gap-2">
          <select aria-label="Activity metric" className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm"
            value={metric} onChange={(e) => setMetric(e.target.value as keyof typeof metrics)}>
            {Object.entries(metrics).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </select>
          {range}
        </div>
      </header>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 px-4 pt-2 text-xs tabular-nums">
        {(Object.keys(metrics) as Array<keyof typeof metrics>).map((key) => (
          <div key={key} className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">{metrics[key].label}</dt>
            <dd className="text-sm font-semibold">{total(key).toLocaleString("en")}</dd>
          </div>
        ))}
      </dl>
      <div className="p-2 pr-4">
        {total(metric) === 0 ? <p className="grid h-[clamp(8.5rem,18vh,16rem)] place-items-center text-sm text-muted-foreground">No {metrics[metric].label.toLowerCase()} in this period.</p> :
          <ChartContainer config={{ ...metrics, ...states }} className="aspect-auto h-[clamp(8.5rem,18vh,16rem)] w-full min-w-0 focus-within:ring-2">
            {metric === "reports" ? (
              <BarChart accessibilityLayer data={data} margin={{ top: 10, right: 8 }} aria-label="Daily reports by state">
                {axes}
                {Object.keys(states).map((key) => (
                  <Bar key={key} stackId="state" dataKey={key} maxBarSize={32} fill={`var(--color-${key})`} isAnimationActive={false} />
                ))}
              </BarChart>
            ) : (
              <AreaChart accessibilityLayer data={data} margin={{ top: 10, right: 8 }} aria-label={`Daily ${metrics[metric].label}`}>
                <defs>
                  <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={metrics[metric].color} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={metrics[metric].color} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                {axes}
                <Area type="linear" dataKey={metric} stroke={metrics[metric].color} strokeWidth={2.5} fill={`url(#${gradient})`}
                  dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              </AreaChart>
            )}
          </ChartContainer>}
      </div>
      {metric === "reports" && <div className="flex flex-wrap gap-x-4 gap-y-1 px-5 pb-4 text-xs">
        {(Object.keys(states) as Array<keyof typeof states>).map((key) => (
          <span key={key} className="border-l-2 pl-2" style={{ borderColor: states[key].color }}>
            {states[key].label} {data.reduce((sum, day) => sum + day[key], 0)}
          </span>
        ))}
      </div>}
    </>
  );
}
