import {
  ActivitySkeleton, ChartCardSkeleton, DistributionSkeleton, Lines, ListRows, Loading,
  MetricsSkeleton, SessionPanels, Skeleton, StatsChartsSkeleton,
} from "@/components/Shimmer";
import { cn } from "@/lib/utils";

function Toolbar() {
  return (
    <div className="flex items-center justify-between gap-3">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-9 w-44 rounded-lg" />
    </div>
  );
}

function OverviewSummarySkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 rounded-[14px] border bg-card px-4 py-3 sm:grid-cols-[8rem_minmax(0,1fr)] lg:col-span-2">
          <Skeleton className="mx-auto h-20 w-12 rounded-lg sm:row-span-3 sm:h-24 sm:w-14" />
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="w-28" />
          </div>
          <div className="col-span-2 flex h-5 items-center gap-3 sm:col-span-1">
            <Skeleton className="w-32" />
            <Skeleton className="h-1.5 flex-1 rounded-full" />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <Lines lines={2} />
            <Skeleton className="mt-2.5 w-2/3 sm:hidden" />
          </div>
        </div>
        <div className="divide-y rounded-[14px] border bg-card px-4 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-11 items-center gap-4">
              <Skeleton className="w-1/3" /><Skeleton className="h-5 w-9" /><Skeleton className="w-1/3" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-4 rounded-[14px] border bg-card p-4 lg:flex-row lg:items-center">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-2 rounded-full lg:flex-1" />
        <Skeleton className="w-3/4 lg:w-1/2" />
        <Skeleton className="w-2/3 sm:hidden" />
      </div>
    </div>
  );
}

function PhoneGridSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-8 w-20 rounded-md xl:w-2/5" />
        <Skeleton className="ml-auto h-8 w-28 rounded-md sm:w-60" />
      </div>
      <div className="grid gap-3 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="grid h-[164px] grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 rounded-[15px] border bg-card p-4 min-[480px]:flex min-[480px]:h-80 min-[480px]:flex-col min-[480px]:items-stretch">
            <Skeleton className="h-5 w-24 max-[479px]:col-start-2" />
            <Skeleton className="mx-auto h-24 w-14 rounded-lg max-[479px]:col-start-1 max-[479px]:row-span-2 max-[479px]:row-start-1 min-[480px]:my-auto min-[480px]:h-36 min-[480px]:w-20" />
            <Lines lines={2} />
            <div className="col-span-2 flex flex-col gap-2">
              <Skeleton className="h-1.5 rounded-full" /><Skeleton className="w-3/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProjectsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="flex gap-3 overflow-hidden sm:grid sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex w-[82%] shrink-0 flex-col gap-6 rounded-xl border bg-card p-4 sm:w-auto">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1"><Lines lines={2} /></div>
              <Skeleton className="h-9 w-20" />
            </div>
            <Lines />
            <div className="grid grid-cols-3 gap-3 border-t pt-3">
              {[0, 1, 2].map((j) => <Skeleton key={j} className="h-7" />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MatrixSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-96" />
      <div className="divide-y overflow-hidden rounded-lg border">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className={cn("grid grid-cols-[7rem_repeat(3,minmax(0,1fr))] items-center gap-4 px-3 sm:grid-cols-[10rem_repeat(6,minmax(0,1fr))]", i ? "h-12" : "h-16")}>
            <Skeleton className={i % 2 ? "w-4/5" : "w-3/5"} />
            {Array.from({ length: 6 }, (_, j) => (
              <Skeleton key={j} className={cn("mx-auto", j >= 3 && "hidden sm:block", i ? "h-4 w-12" : "h-7 w-20")} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function HomeSkeleton({ tab, searching }: { tab: string; searching?: boolean }) {
  return (
    <Loading label={`Loading ${tab}`} className="flex flex-col gap-6">
      {searching && <Skeleton className="w-52" />}
      {tab === "compatibility" ? <MatrixSkeleton /> : tab === "updates" ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-16 w-72 rounded-md sm:h-8 sm:w-[32rem]" />
            <Skeleton className="h-8 w-24 rounded-md" />
          </div>
          {[2, 4].map((rows) => (
            <div key={rows} className="flex flex-col gap-3">
              <Skeleton className="h-4 w-24" />
              <ListRows rows={rows} avatar />
            </div>
          ))}
        </>
      ) : tab === "repos" ? (
        <div className="flex flex-col gap-8">
          {!searching && <ProjectsSkeleton />}
          <div className="grid gap-3 lg:grid-cols-2">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-col gap-4 rounded-xl border bg-card p-4">
                <Skeleton className="h-5 w-40" />
                <Lines lines={2} />
                <Skeleton className="h-9 w-44 rounded-lg" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-4"><Toolbar /><ListRows rows={4} /></div>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {!searching && <OverviewSummarySkeleton />}
          <PhoneGridSkeleton />
        </div>
      )}
    </Loading>
  );
}

export function DeviceSkeleton() {
  return (
    <Loading label="Loading phone" className="flex flex-col gap-10">
      <div className="flex flex-col gap-5">
        <Skeleton className="h-6 w-24" />
        <div className="grid gap-5 md:grid-cols-[minmax(0,20rem)_1fr] md:gap-8 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <div className="flex min-w-0 flex-col gap-3">
            <Skeleton className="h-[200px] rounded-2xl md:aspect-[4/5] md:h-auto" />
            <Lines lines={2} />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <Skeleton className="h-7 w-72" /><Skeleton className="h-6 w-44" />
            <Skeleton className="h-4 w-60" />
            <Lines lines={3} />
            <div className="grid grid-cols-2 gap-x-4 gap-y-6 rounded-lg border p-4 sm:gap-x-8">
              {[0, 1, 2, 3].map((i) => <Lines key={i} lines={2} />)}
              <Skeleton className="col-span-2 h-2 rounded-full" />
            </div>
            <Lines lines={2} />
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-3"><Toolbar /><ListRows rows={2} /></div>
      <div className="flex flex-col gap-3"><Skeleton className="h-5 w-16" /><ListRows rows={4} /></div>
    </Loading>
  );
}

function Identity({ personal }: { personal?: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <Skeleton className={cn("shrink-0", personal ? "size-14 rounded-full sm:size-16" : "size-16 rounded-2xl sm:size-20")} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className="h-5 w-48" /><Skeleton className="w-64" />
      </div>
    </div>
  );
}

export function ProfileSkeleton() {
  return (
    <Loading label="Loading profile" className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-5 rounded-[14px] border bg-card p-4 sm:p-6">
        <Identity personal />
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((i) => (
            <div key={i} className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
              <Skeleton className="w-28" /><Skeleton className="h-5 w-12" />
            </div>
          ))}
        </div>
        <Skeleton className="h-9 w-28 rounded-lg" />
      </div>
      <Skeleton className="h-9 w-96 rounded-md" />
      <ListRows rows={2} />
    </Loading>
  );
}

export function PublicProfileSkeleton() {
  return (
    <Loading label="Loading maintainer" className="mx-auto flex w-full max-w-4xl flex-col gap-8">
      <Identity />
      <MetricsSkeleton count={5} hint={false} className="gap-0 divide-x divide-y rounded-[14px] bg-card sm:grid-cols-5 sm:divide-y-0" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-5 w-44" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 rounded-[14px] border p-3">
              <Skeleton className="size-14 rounded-lg" /><div className="flex-1"><Lines /></div>
            </div>
          ))}
        </div>
      </div>
      <ListRows rows={3} />
    </Loading>
  );
}

export function StatsSkeleton() {
  return (
    <Loading label="Loading statistics" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <Skeleton className="h-6 w-24" /><Skeleton className="h-8 w-44" />
      </div>
      <MetricsSkeleton />
      <StatsChartsSkeleton />
    </Loading>
  );
}

export function ReportsSkeleton({ tab = "overview" }: { tab?: string }) {
  return (
    <Loading label="Loading reports" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 border-b pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Skeleton className="h-6 w-20" /><Skeleton className="h-7 w-72" />
        </div>
        <div className="flex gap-2 sm:w-96">
          <Skeleton className="h-9 flex-1 rounded-md" /><Skeleton className="h-9 flex-1 rounded-md" />
        </div>
      </div>
      {tab === "sessions" ? <SessionPanels /> : tab === "reports" ? (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_13rem_8rem]">
            <Skeleton className="h-9 rounded-lg" />
            <Skeleton className="h-9 rounded-lg" />
            <Skeleton className="hidden h-9 rounded-lg sm:block" />
          </div>
          <ListRows rows={9} />
        </>
      ) : tab === "performance" ? (
        <>
          <Skeleton className="h-9 w-full max-w-md rounded-lg" />
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-12">
            <ChartCardSkeleton className="lg:col-span-7" chartClassName="h-64" />
            <ListRows rows={8} className="lg:col-span-5" />
          </div>
        </>
      ) : (
        <>
          <MetricsSkeleton />
          <div className="grid min-w-0 gap-4 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-7"><ActivitySkeleton /></div>
            <DistributionSkeleton />
          </div>
        </>
      )}
    </Loading>
  );
}

export function ReportDetailSkeleton() {
  return (
    <Loading label="Loading report" className="flex flex-col gap-6">
      <Skeleton className="h-5 w-20" />
      <div className="flex flex-col gap-4 rounded-[14px] border bg-card p-4 sm:p-6">
        <Skeleton className="h-7 w-60" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <div className="grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => <Lines key={i} lines={2} />)}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-4 rounded-[14px] border bg-card p-4">
            <Skeleton className="h-4 w-32" /><Lines />
          </div>
        ))}
      </div>
    </Loading>
  );
}

export function ArticleSkeleton() {
  return (
    <div className="mx-auto flex min-w-0 max-w-3xl flex-col gap-6 px-5 py-8">
      <Skeleton className="h-8 w-80" />
      <Lines lines={2} />
      <Skeleton className="h-6 w-52" />
      <Lines lines={5} />
      <Skeleton className="h-32 rounded-lg" />
      <Lines lines={4} />
    </div>
  );
}

export function DocsSkeleton({ reference = false }: { reference?: boolean }) {
  return (
    <Loading label={reference ? "Loading API reference" : "Loading documentation"} className="mx-auto grid max-w-[90rem] md:grid-cols-[16rem_1fr]">
      <div className="hidden min-h-[calc(100dvh-4rem)] border-r p-5 md:block">
        <Skeleton className="mb-6 h-9 rounded-md" /><Lines lines={15} />
      </div>
      <div className={cn("min-w-0", reference && "grid lg:grid-cols-2")}>
        <ArticleSkeleton />
        {reference && <div className="hidden flex-col gap-5 p-6 lg:flex"><Skeleton className="h-52" /><Skeleton className="h-80" /></div>}
      </div>
    </Loading>
  );
}
