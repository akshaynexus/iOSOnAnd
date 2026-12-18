import { useId, useState } from "react";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartCard, nf } from "@/components/charts";
import { reducedMotion } from "@/components/motion";
import { familyName } from "@/components/repoInfo";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { PublicStats } from "@/lib/client";
import { cn } from "@/lib/utils";

const GPU_LABELS: Record<string, string> = {
  "native-metal": "Native Metal",
  "metal-vulkan": "Metal / Vulkan",
  "metal-gl": "Metal / OpenGL",
  gles: "OpenGL ES",
  "virtio-gpu": "Virtio-GPU",
  cpu: "CPU",
  other: "Other",
};

const dateFmt = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const dayLabel = (day: string) => dateFmt.format(new Date(`${day}T00:00:00Z`));

type ActivityMetric = "all" | "views" | "searches" | "status_changes";

const ACTIVITY_CONFIG: ChartConfig = {
  views: { label: "Phone views", color: "var(--viz-1)" },
  searches: { label: "Searches", color: "var(--viz-3)" },
  status_changes: { label: "Status changes", color: "var(--viz-2)" },
};

const AREA_CONFIG: ChartConfig = {
  works: { label: "Works", color: "var(--works)" },
  in_progress: { label: "In progress", color: "var(--progress)" },
  broken: { label: "Broken", color: "var(--broken)" },
};

const ECOSYSTEM_CONFIG: ChartConfig = {
  count: { label: "Count", color: "var(--viz-1)" },
};

export default function StatsCharts({ stats }: { stats: PublicStats }) {
  const [activityMetric, setActivityMetric] = useState<ActivityMetric>("all");
  const [ecoMode, setEcoMode] = useState<"families" | "gpu">("families");
  const gradId = "stats-act-" + useId().replace(/[^a-z0-9]/gi, "");
  const animate = !reducedMotion();

  const daily = stats.daily;
  const sum = (k: "views" | "searches" | "status_changes") => daily.reduce((acc, d) => acc + d[k], 0);
  const visibleActivity: Array<"views" | "searches" | "status_changes"> =
    activityMetric === "all" ? ["views", "searches", "status_changes"] : [activityMetric];

  const areaRows = (stats.area_progress ?? []).slice(0, 10);
  const familyRows = (stats.project_families ?? []).slice(0, 8).map((f) => ({
    label: familyName(f.family),
    count: f.repos,
  }));
  const gpuRows = (stats.gpu_methods ?? []).slice(0, 8).map((g) => ({
    label: GPU_LABELS[g.method] ?? g.method,
    count: g.devices,
  }));
  const ecoRows = ecoMode === "families" ? familyRows : gpuRows;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ChartCard
        title="Daily activity"
        bodyClassName="gap-3 p-4"
        aside={
          <div role="group" aria-label="Activity metric" className="inline-flex rounded-md border p-0.5">
            {(
              [
                ["all", "All"],
                ["views", "Views"],
                ["searches", "Searches"],
                ["status_changes", "Edits"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={activityMetric === k}
                onClick={() => setActivityMetric(k)}
                className={cn(
                  "h-7 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activityMetric === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs tabular-nums">
          {visibleActivity.map((k) => (
            <div key={k} className="flex items-baseline gap-2">
              <dt className="border-l-[3px] pl-1.5 text-muted-foreground" style={{ borderColor: ACTIVITY_CONFIG[k].color }}>
                {ACTIVITY_CONFIG[k].label}
              </dt>
              <dd className="text-sm font-semibold text-foreground">{nf.format(sum(k))}</dd>
            </div>
          ))}
        </dl>
        <ChartContainer config={ACTIVITY_CONFIG} className="h-56 w-full min-w-0 aspect-auto sm:h-60">
          <ComposedChart data={daily} accessibilityLayer aria-label="Daily site activity" margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 5" strokeOpacity={0.35} />
            <XAxis dataKey="day" tickFormatter={dayLabel} minTickGap={24} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} tickMargin={8} />
            <YAxis width={38} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
            <ChartTooltip
              isAnimationActive={false}
              cursor={{ stroke: "var(--border)", strokeWidth: 1, strokeDasharray: "3 3" }}
              content={<ChartTooltipContent labelFormatter={(_, payload) => dayLabel(String(payload?.[0]?.payload?.day ?? ""))} />}
            />
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ACTIVITY_CONFIG[visibleActivity[0]].color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={ACTIVITY_CONFIG[visibleActivity[0]].color} stopOpacity={0.01} />
              </linearGradient>
            </defs>
            {visibleActivity.map((k, i) =>
              i === 0 ? (
                <Area
                  key={k}
                  type="monotone"
                  dataKey={k}
                  stroke={`var(--color-${k})`}
                  strokeWidth={2.25}
                  fill={`url(#${gradId})`}
                  dot={daily.length <= 10 ? { r: 3, strokeWidth: 1.5, fill: "var(--card)" } : false}
                  activeDot={{ r: 5 }}
                  isAnimationActive={animate}
                  animationDuration={500}
                  animationEasing="ease-out"
                />
              ) : (
                <Line
                  key={k}
                  type="monotone"
                  dataKey={k}
                  stroke={`var(--color-${k})`}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                  isAnimationActive={animate}
                  animationDuration={500}
                  animationEasing="ease-out"
                />
              ),
            )}
          </ComposedChart>
        </ChartContainer>
      </ChartCard>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <ChartCard title="Hardware area readiness" aside="iOS checklists" bodyClassName="gap-3 p-4">
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {(["works", "in_progress", "broken"] as const).map((k) => (
              <div key={k} className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-[2px]" style={{ backgroundColor: AREA_CONFIG[k].color }} aria-hidden />
                <span>{AREA_CONFIG[k].label}</span>
              </div>
            ))}
          </dl>
          {areaRows.length ? (
            <ChartContainer config={AREA_CONFIG} className="h-64 w-full min-w-0 aspect-auto">
              <BarChart data={areaRows} layout="vertical" accessibilityLayer aria-label="Hardware area readiness across phones" margin={{ top: 2, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid horizontal={false} strokeDasharray="3 5" strokeOpacity={0.35} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={104} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                <ChartTooltip isAnimationActive={false} cursor={{ fill: "var(--muted)", opacity: 0.35 }} content={<ChartTooltipContent />} />
                <Bar dataKey="works" stackId="a" fill="var(--color-works)" barSize={14} isAnimationActive={animate} animationDuration={500} />
                <Bar dataKey="in_progress" stackId="a" fill="var(--color-in_progress)" barSize={14} isAnimationActive={animate} animationDuration={500} />
                <Bar dataKey="broken" stackId="a" fill="var(--color-broken)" barSize={14} radius={[0, 3, 3, 0]} isAnimationActive={animate} animationDuration={500} />
              </BarChart>
            </ChartContainer>
          ) : (
            <p className="py-8 text-sm text-muted-foreground">No area reports yet.</p>
          )}
        </ChartCard>

        <ChartCard
          title={ecoMode === "families" ? "Repos by project family" : "GPU acceleration methods"}
          bodyClassName="gap-3 p-4"
          aside={
            <div role="group" aria-label="Ecosystem breakdown" className="inline-flex rounded-md border p-0.5">
              {(
                [
                  ["families", "Families"],
                  ["gpu", "GPU stack"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={ecoMode === k}
                  onClick={() => setEcoMode(k)}
                  className={cn(
                    "h-7 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    ecoMode === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        >
          {ecoRows.length ? (
            <ChartContainer config={ECOSYSTEM_CONFIG} className="h-[17.75rem] w-full min-w-0 aspect-auto">
              <BarChart data={ecoRows} layout="vertical" accessibilityLayer aria-label={ecoMode === "families" ? "Repos by project family" : "Phones by GPU method"} margin={{ top: 2, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid horizontal={false} strokeDasharray="3 5" strokeOpacity={0.35} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="label" width={116} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} />
                <ChartTooltip
                  isAnimationActive={false}
                  cursor={{ fill: "var(--muted)", opacity: 0.35 }}
                  content={
                    <ChartTooltipContent
                      formatter={(value) => (
                        <div className="flex w-full items-center justify-between gap-4 tabular-nums">
                          <span className="text-muted-foreground">{ecoMode === "families" ? "Repos" : "Phones"}</span>
                          <strong className="font-semibold text-foreground">{nf.format(Number(value ?? 0))}</strong>
                        </div>
                      )}
                    />
                  }
                />
                <Bar
                  key={ecoMode}
                  dataKey="count"
                  fill={ecoMode === "families" ? "var(--viz-1)" : "var(--viz-3)"}
                  barSize={16}
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={animate}
                  animationDuration={500}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ChartContainer>
          ) : (
            <p className="py-8 text-sm text-muted-foreground">No data recorded yet.</p>
          )}
        </ChartCard>
      </div>
    </div>
  );
}
