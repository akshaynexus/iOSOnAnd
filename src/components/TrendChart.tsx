import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis, type MouseHandlerDataParam } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { reducedMotion } from "@/components/motion";

interface Props {
  title: string;
  lines: Array<{ label: string; color: string; dash?: number[] }>;
  values: (number | null)[][];
  unit: string;
  hidden: number[];
  current: number;
  onInspect: (index: number) => void;
}

/** Keep each upload on the x-axis even if one or more sensors are missing. */
export default function TrendChart({ title, lines, values, unit, hidden, current, onInspect }: Props) {
  const config = useMemo<ChartConfig>(() => Object.fromEntries(lines.map((line, i) => [
    `series${i}`, { label: line.label, color: `var(${line.color})` },
  ])), [lines]);
  const data = useMemo(() => values[0].map((_, i) => ({
    run: i + 1,
    ...Object.fromEntries(values.map((v, j) => [`series${j}`, v[i]])),
  })), [values]);
  const inspect = ({ activeTooltipIndex }: MouseHandlerDataParam) => {
    if (activeTooltipIndex == null) return;
    const i = Number(activeTooltipIndex);
    if (Number.isInteger(i) && i >= 0 && i < data.length) onInspect(i);
  };

  const animate = !reducedMotion();
  return (
    <ChartContainer config={config} className="aspect-auto h-56 w-full min-w-0 touch-pan-y rounded-md focus-within:ring-2 focus-within:ring-ring sm:h-60">
      <LineChart accessibilityLayer aria-label={title} data={data} margin={{ top: 12, right: 15, bottom: 0, left: 0 }}
        onMouseMove={inspect} onClick={inspect} onTouchStart={inspect} onTouchMove={inspect}>
        <CartesianGrid vertical={false} strokeDasharray="3 5" />
        <XAxis dataKey="run" axisLine={false} tickLine={false} tickMargin={8} minTickGap={16} tickFormatter={(n) => `#${n}`} />
        <YAxis width={52} tickLine={false} axisLine={false} tickMargin={8} includeHidden
          domain={unit === "°C" ? ["dataMin - 3", "dataMax + 3"] : [0, "auto"]}
          tickFormatter={(v) => unit === "°C" ? `${v}°` : String(v)} />
        <ReferenceLine x={current + 1} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
        <ChartTooltip cursor={false} isAnimationActive={false} filterNull={false}
          content={<ChartTooltipContent indicator="line" labelFormatter={(_, payload) => `#${payload[0]?.payload.run} · ${unit}`}
            formatter={(value, name, item) => (
              <div className="flex w-full items-center justify-between gap-4 tabular-nums">
                <span style={{ borderLeftColor: item.color }} className="border-l-2 pl-2">{name}</span>
                <strong>{value == null ? "No reading" : `${Number(Number(value).toFixed(1))} ${unit}`}</strong>
              </div>
            )} />} />
        {lines.map((line, i) => values[i].some((v) => v != null) && (
          <Line key={line.label} dataKey={`series${i}`} name={line.label} type="linear" hide={hidden.includes(i)}
            stroke={`var(--color-series${i})`} strokeDasharray={line.dash?.join(" ")} strokeWidth={2.5}
            dot={{ r: 3, fill: "var(--card)", strokeWidth: 2 }} activeDot={{ r: 5 }}
            connectNulls={false} isAnimationActive={animate} animationDuration={450} animationEasing="ease-out" />
        ))}
      </LineChart>
    </ChartContainer>
  );
}
