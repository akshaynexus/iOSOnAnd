import type { ReactNode } from "react";
import ReactSkeleton from "react-loading-skeleton";
import { cn } from "@/lib/utils";

/** One announcement per loading region. Hide the library's live region on each individual bar. */
export function Loading({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-label={label} className={cn("min-w-0", className)}>
      <span className="sr-only">{label}</span>
      <div aria-hidden className="contents">{children}</div>
    </div>
  );
}

/** Size the outer span so percentage widths resolve even in flex rows. */
export function Skeleton({ className }: { className?: string }) {
  return <ReactSkeleton inline containerClassName={cn("shimmer block h-3 min-w-0 max-w-full rounded", className)} />;
}

export function Lines({ lines = 3 }: { lines?: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={["w-11/12", "w-3/4", "w-5/6", "w-3/5"][i % 4]} />
      ))}
    </div>
  );
}

/** Compact account, claim, key and activity rows. */
export function ListRows({ rows = 3, avatar = false, className }: { rows?: number; avatar?: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0 divide-y overflow-hidden rounded-lg border", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-w-0 items-center gap-3 px-4 py-3">
          {avatar && <Skeleton className="size-9 shrink-0 rounded-full" />}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={cn("h-3.5 max-w-sm", ["w-2/3", "w-1/2", "w-3/5"][i % 3])} />
            <Skeleton className="w-1/3 max-w-40" />
          </div>
          <Skeleton className="h-5 w-16 rounded-md" />
        </div>
      ))}
    </div>
  );
}

export function MetricsSkeleton({ count = 4, className, hint = true }: { count?: number; className?: string; hint?: boolean }) {
  return (
    <div className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex min-w-0 flex-col gap-2 bg-card px-4 py-3.5">
          <Skeleton className="w-20" />
          <Skeleton className={i % 2 ? "h-5 w-16" : "h-5 w-12"} />
          {hint && <Skeleton className="w-28" />}
        </div>
      ))}
    </div>
  );
}

function CardHeader() {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 border-b px-4 py-2.5">
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-8 w-28 rounded-md" />
    </div>
  );
}

export function ChartCardSkeleton({ className, chartClassName = "h-56 sm:h-60" }: { className?: string; chartClassName?: string }) {
  return (
    <div className={cn("min-w-0 overflow-hidden rounded-lg border bg-card", className)}>
      <CardHeader />
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-4 w-3/5 max-w-80" />
        <Skeleton className={cn("rounded-lg", chartClassName)} />
      </div>
    </div>
  );
}

export function StatsChartsSkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ChartCardSkeleton />
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <ChartCardSkeleton chartClassName="h-64" />
        <ChartCardSkeleton chartClassName="h-[17.75rem]" />
      </div>
    </div>
  );
}

export function ActivitySkeleton() {
  return <ChartCardSkeleton chartClassName="h-44 sm:h-48" />;
}

/** Device activity spans both rows alongside the daily chart and downloads. */
export function DistributionSkeleton() {
  return (
    <>
      <div className="min-w-0 overflow-hidden rounded-lg border bg-card lg:col-span-5 lg:col-start-8 lg:row-span-2 lg:row-start-1">
        <CardHeader />
        <ListRows rows={8} className="rounded-none border-0" />
      </div>
      <ChartCardSkeleton className="lg:col-span-7" chartClassName="h-36" />
    </>
  );
}

export function SessionPanels() {
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-12">
      <div className="overflow-hidden rounded-lg border bg-card lg:col-span-4">
        <CardHeader />
        <ListRows rows={9} className="rounded-none border-0" />
      </div>
      <div className="min-w-0 overflow-hidden rounded-lg border bg-card lg:col-span-8">
        <div className="flex flex-col gap-2 px-4 py-3">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="w-64" />
        </div>
        <MetricsSkeleton className="rounded-none border-x-0" />
        <div className="grid gap-4 p-4 md:grid-cols-2">
          <Skeleton className="h-44 rounded-lg md:col-span-2" />
          <Skeleton className="h-36 rounded-lg" />
          <Skeleton className="h-36 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

export function SessionsSkeleton() {
  return <Loading label="Loading sessions"><SessionPanels /></Loading>;
}
