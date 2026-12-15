import { useId, useState } from "react";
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

export default function ReportActivity({ daily }: { daily: TelemetryStats["daily"] }) {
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
      <div className="grid grid-cols-3 border-b" role="group" aria-label="Daily activity">
        {(Object.keys(metrics) as Array<keyof typeof metrics>).map((key) => (
          <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}
            className="flex min-w-0 flex-col gap-1 border-b-2 border-transparent px-3 py-1.5 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset aria-pressed:bg-muted/40 lg:flex-row lg:items-center lg:justify-between lg:px-5"
            style={metric === key ? { borderColor: metrics[key].color } : undefined}>
            <span className="text-xs text-muted-foreground">{metrics[key].label}</span>
            <span className="text-xl font-semibold tabular-nums">{total(key).toLocaleString("en")}</span>
          </button>
        ))}
      </div>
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
