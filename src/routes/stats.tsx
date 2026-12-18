// /stats — public usage statistics and ecosystem readiness: animated Recharts
// daily activity, hardware area progress, project family and GPU method charts,
// and tabbed leaderboards. Counts only (GET /api/stats); nothing personal is stored.
import { lazy, Suspense, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { RouteError, RoutePending } from "@/components/Page";
import { ChartCardSkeleton } from "@/components/Shimmer";
import { PhoneOutline } from "@/components/common";
import { CountUp } from "@/components/motion";
import { loadStats } from "@/lib/client";
import { cn } from "@/lib/utils";
import { seo } from "@/lib/seo";

const StatsCharts = lazy(() => import("@/components/StatsCharts"));

type Range = "7" | "30" | "all";
type Board = "viewed" | "searched" | "updated" | "maintainers" | "terms" | "profiles";

export const Route = createFileRoute("/stats")({
  validateSearch: (s: Record<string, unknown>): { range?: Range } => (s.range === "7" || s.range === "all" ? { range: s.range } : {}),
  loaderDeps: ({ search }) => ({ range: search.range ?? "30" }),
  loader: ({ deps }) => loadStats({ data: deps.range }),
  head: () =>
    seo({
      title: "Statistics: iOSOnAnd",
      description: "The most viewed and most searched phones, hardware area readiness, project families and maintainer activity on the iOSOnAnd tracker.",
      path: "/stats",
    }),
  component: StatsPage,
  errorComponent: RouteError,
  pendingComponent: RoutePending,
});

const RANGE_LABEL: Record<Range, string> = { "7": "7d", "30": "30d", all: "All time" };
const CARD = "rounded-lg border bg-card text-card-foreground";
const nf = new Intl.NumberFormat("en");

function KpiTile({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 bg-card px-4 py-3">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="text-2xl leading-tight font-semibold tracking-tight tabular-nums">
        <CountUp value={value} />
      </dd>
      <dd className="truncate text-xs text-muted-foreground">{hint}</dd>
    </div>
  );
}

function Thumb({ src }: { src: string }) {
  const opaque = /\.jpe?g(?:[?#]|$)/i.test(src);
  return (
    <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted/60">
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className={cn("max-h-full max-w-full object-contain p-0.5", opaque && "mix-blend-multiply dark:mix-blend-normal")}
        />
      ) : (
        <PhoneOutline className="h-5 w-auto text-muted-foreground/60" />
      )}
    </span>
  );
}

function PhoneLink({ slug, name, image_url }: { slug: string; name: string; image_url: string }) {
  return (
    <Link to="/device/$slug" params={{ slug }} className="flex min-w-0 items-center gap-2.5 hover:underline">
      <Thumb src={image_url} />
      <span className="truncate font-medium">{name}</span>
    </Link>
  );
}

function RankedList<T>({
  unit,
  rows,
  value,
  label,
  empty = "Nothing yet in this range.",
}: {
  unit: string;
  rows: T[];
  value: (r: T) => number;
  label: (r: T) => React.ReactNode;
  empty?: string;
}) {
  if (!rows.length) return <p className="p-6 text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(1, ...rows.map(value));
  return (
    <ol className="grid gap-x-6 gap-y-2.5 p-4 md:grid-cols-2">
      {rows.map((r, i) => (
        <li key={i} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
          <span className="text-xs text-muted-foreground tabular-nums">{i + 1}</span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="min-w-0 truncate text-sm">{label(r)}</div>
            <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span
                className="block h-full rounded-full bg-viz-1 transition-[width] duration-500 ease-out"
                style={{ width: `${(value(r) / max) * 100}%` }}
              />
            </span>
          </div>
          <span className="text-sm font-semibold tabular-nums" title={`${value(r)} ${unit}`}>
            {nf.format(value(r))}
          </span>
        </li>
      ))}
    </ol>
  );
}

const BOARDS: Array<{ key: Board; label: string }> = [
  { key: "viewed", label: "Most viewed" },
  { key: "searched", label: "Most searched" },
  { key: "updated", label: "Most updated" },
  { key: "maintainers", label: "Maintainers" },
  { key: "terms", label: "Search terms" },
  { key: "profiles", label: "Profiles" },
];

function StatsPage() {
  const s = Route.useLoaderData();
  const navigate = useNavigate();
  const range = (Route.useSearch().range ?? "30") as Range;
  const [board, setBoard] = useState<Board>("viewed");

  if (!s) return <p className="text-muted-foreground">Statistics are not available right now.</p>;
  const t = s.totals;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <h1 className="text-lg font-semibold tracking-tight">Statistics</h1>
        <div role="group" aria-label="Range" className="inline-flex rounded-md border p-0.5">
          {(["7", "30", "all"] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => void navigate({ to: "/stats", search: r === "30" ? {} : { range: r }, replace: true })}
              className={cn(
                "h-7 rounded px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                range === r ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {RANGE_LABEL[r]}
            </button>
          ))}
        </div>
      </div>

      <dl aria-label="Tracker totals" className={cn(CARD, "grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-4")}>
        <KpiTile
          label="Tracked phones"
          value={t.devices}
          hint={`${nf.format(t.booting ?? 0)} booting · ${nf.format(t.gpu_accelerated)} GPU accel`}
        />
        <KpiTile
          label="Tracked repos"
          value={t.repos}
          hint={`${nf.format(t.maintainers)} maintainers`}
        />
        <KpiTile
          label="Working iOS areas"
          value={t.working_areas}
          hint={`${nf.format(t.status_changes)} status edits`}
        />
        <KpiTile
          label="Phone views"
          value={t.device_views}
          hint={`${nf.format(t.searches)} searches · ${nf.format(t.profile_views)} profile views`}
        />
      </dl>

      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <ChartCardSkeleton height={220} label="Loading activity chart" />
            <div className="grid gap-4 lg:grid-cols-2">
              <ChartCardSkeleton height={240} label="Loading area readiness chart" />
              <ChartCardSkeleton height={240} label="Loading ecosystem chart" />
            </div>
          </div>
        }
      >
        <StatsCharts stats={s} />
      </Suspense>

      <section className={cn(CARD, "overflow-hidden")}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 pt-2.5">
          <nav aria-label="Leaderboards" className="flex items-center gap-1 overflow-x-auto">
            {BOARDS.map((item) => {
              const active = board === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setBoard(item.key)}
                  className={cn(
                    "relative shrink-0 px-2.5 pb-2.5 pt-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm",
                    active ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                  {active && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-foreground" />}
                </button>
              );
            })}
          </nav>
        </div>

        {board === "viewed" && (
          <RankedList unit="views" rows={s.most_viewed} value={(r) => r.views} label={(r) => <PhoneLink {...r} />} />
        )}
        {board === "searched" && (
          <RankedList unit="searches" rows={s.most_searched} value={(r) => r.searches} label={(r) => <PhoneLink {...r} />} />
        )}
        {board === "updated" && (
          <RankedList unit="status changes" rows={s.most_updated} value={(r) => r.changes} label={(r) => <PhoneLink {...r} />} />
        )}
        {board === "maintainers" && (
          <RankedList
            unit="status changes"
            rows={s.top_contributors}
            value={(r) => r.changes}
            label={(r) =>
              r.id ? (
                <Link to="/u/$id" params={{ id: r.github_login || String(r.id) }} className="hover:underline">
                  <span className="font-medium">{r.label}</span>
                  <span className="text-muted-foreground"> · {r.phones} phone{r.phones === 1 ? "" : "s"}</span>
                </Link>
              ) : (
                r.label
              )
            }
          />
        )}
        {board === "terms" && (
          <RankedList
            unit="searches"
            rows={s.search_terms}
            value={(r) => r.searches}
            label={(r) => (
              <Link to="/" search={{ q: r.term }} className="font-mono text-xs hover:underline">
                {r.term}
              </Link>
            )}
          />
        )}
        {board === "profiles" && (
          <RankedList
            unit="views"
            rows={s.most_viewed_profiles}
            value={(r) => r.views}
            label={(r) => (
              <Link to="/u/$id" params={{ id: r.github_login || String(r.id) }} className="font-medium hover:underline">
                {r.label}
              </Link>
            )}
          />
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        Counts only: a phone or profile counts once per visitor and day, and a search counts when it matches a phone. Nothing about who viewed or
        searched is stored.
      </p>
    </div>
  );
}
