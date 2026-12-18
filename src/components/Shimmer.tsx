import Skeleton from "react-loading-skeleton";
import { cn } from "@/lib/utils";

export { Skeleton };

/** Shimmer card matching our standard ChartCard layout. */
export function ChartCardSkeleton({ height = 220, className, label = "Loading chart" }: { height?: number; className?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("overflow-hidden rounded-lg border bg-card", className)}>
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <Skeleton width={140} height={16} />
        <Skeleton width={96} height={24} borderRadius={6} />
      </div>
      <div className="p-4">
        <Skeleton height={height} borderRadius={8} />
      </div>
    </div>
  );
}

/** Shimmer list card for ranked devices or sessions. */
export function ListCardSkeleton({ rows = 6, className, label = "Loading list" }: { rows?: number; className?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("overflow-hidden rounded-lg border bg-card", className)}>
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <Skeleton width={120} height={16} />
        <Skeleton width={72} height={24} borderRadius={6} />
      </div>
      <div className="divide-y">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="space-y-1.5 px-4 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <Skeleton width={`${45 + (i % 3) * 14}%`} height={14} />
              <Skeleton width={56} height={14} />
            </div>
            <Skeleton height={6} borderRadius={999} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shimmer skeleton for the 2-pane Sessions master-detail inspector. */
export function SessionsSkeleton() {
  return (
    <div role="status" aria-label="Loading sessions" className="grid min-w-0 gap-4 lg:grid-cols-12">
      <ListCardSkeleton rows={7} className="lg:col-span-4" label="Loading session list" />
      <div className="overflow-hidden rounded-lg border bg-card lg:col-span-8">
        <div className="border-b px-4 py-3">
          <Skeleton width={180} height={18} />
          <div className="mt-1.5">
            <Skeleton width={260} height={12} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-px border-b bg-border sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-1.5 bg-card px-4 py-3">
              <Skeleton width={64} height={11} />
              <Skeleton width={80} height={22} />
              <Skeleton width={90} height={11} />
            </div>
          ))}
        </div>
        <div className="space-y-4 p-4">
          <Skeleton height={180} borderRadius={8} />
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton height={150} borderRadius={8} />
            <Skeleton height={150} borderRadius={8} />
          </div>
        </div>
      </div>
    </div>
  );
}
