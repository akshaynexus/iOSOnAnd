// Small dependency-free charts for /reports: KPI tiles, horizontal (stacked) bars and per-day
// (stacked) columns. Colours come from the site tokens: --viz-1..3 for series
// identity (fixed order, CVD-checked) and the status tokens for report states.
// Every chart has a visible legend when it has more than one series, value
// labels or a hover tooltip on each mark, and a screen-reader table.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const nf = new Intl.NumberFormat("en");
export const count = (n: number, noun: string) => `${nf.format(n)} ${noun}${n === 1 ? "" : "s"}`;
export const CARD = "rounded-[14px] border bg-card text-card-foreground";

export interface Series {
  key: string;
  label: string;
  /** A CSS colour, normally var(--viz-N) or a status token. */
  color: string;
}

export const VIZ = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)"] as const;

/* ------------------------------------------------------------------ */
/* KPI tiles                                                           */
/* ------------------------------------------------------------------ */

export interface Kpi {
  label: string;
  value: number | null;
  /** Shown instead of the formatted value (e.g. "58.4 fps"). */
  text?: string;
  hint?: ReactNode;
}

export function KpiGrid({ items, className, label }: { items: Kpi[]; className?: string; label?: string }) {
  return (
    <dl aria-label={label} className={cn(CARD, "grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-3 lg:grid-cols-6", className)}>
      {items.map((k) => (
        <div key={k.label} className="flex min-w-0 flex-col gap-1 bg-card px-4 py-3.5 sm:px-5 sm:py-4">
          <dt className="truncate text-xs text-muted-foreground">{k.label}</dt>
          <dd className="text-2xl leading-tight font-semibold tracking-tight tabular-nums">{k.text ?? (k.value == null ? "–" : nf.format(k.value))}</dd>
          {k.hint ? <dd className="truncate text-xs text-muted-foreground">{k.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ */
/* Card, legend, empty state                                           */
/* ------------------------------------------------------------------ */

export function ChartCard({
  title,
  aside,
  children,
  className,
  footer,
  bodyClassName,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
  bodyClassName?: string;
}) {
  return (
    <section className={cn(CARD, "flex min-w-0 flex-col overflow-hidden", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside ? <div className="min-w-0 text-xs text-muted-foreground tabular-nums">{aside}</div> : null}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-3 p-4", bodyClassName)}>{children}</div>
      {footer ? <div className="border-t px-4 py-2.5 text-xs text-muted-foreground">{footer}</div> : null}
    </section>
  );
}

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
      {series.map((s) => (
        <li key={s.key} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-[3px]" style={{ backgroundColor: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

export function EmptyChart({ children = "No data yet." }: { children?: ReactNode }) {
  return <p className="flex min-h-24 flex-1 items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

/* ------------------------------------------------------------------ */
/* Horizontal bars (one row per item, optionally stacked)              */
/* ------------------------------------------------------------------ */

export interface BarRow {
  key: string;
  label: ReactNode;
  /** Plain-text label for the tooltip and the screen-reader table. */
  text: string;
  values: Record<string, number>;
  /** The right-hand value label; defaults to the formatted sum. */
  valueLabel?: ReactNode;
  /** A muted second line under the bar. */
  detail?: ReactNode;
}

export function BarChart({
  series,
  rows,
  unit,
  max,
  caption,
  empty,
}: {
  series: Series[];
  rows: BarRow[];
  unit: string;
  /** The scale's end (e.g. 60 for FPS); defaults to the largest row. */
  max?: number;
  caption: string;
  empty?: ReactNode;
}) {
  if (!rows.length) return <EmptyChart>{empty}</EmptyChart>;
  const sum = (r: BarRow) => series.reduce((s, x) => s + (r.values[x.key] ?? 0), 0);
  const top = Math.max(1, max ?? 0, ...rows.map(sum));
  return (
    <>
      <Legend series={series} />
      <ol className="flex flex-col gap-3">
        {rows.map((r) => {
          const total = sum(r);
          const tip = series
            .filter((s) => (r.values[s.key] ?? 0) > 0 || series.length === 1)
            .map((s) => `${series.length > 1 ? `${s.label}: ` : ""}${nf.format(r.values[s.key] ?? 0)}`)
            .join(" · ");
          return (
            <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
              <div className="min-w-0 truncate text-sm">{r.label}</div>
              <div className="text-right text-sm font-medium tabular-nums">{r.valueLabel ?? `${nf.format(total)}`}</div>
              <div
                className="group relative col-span-2 flex h-2.5 gap-[2px] overflow-visible rounded-full bg-muted"
                title={`${r.text}: ${tip} ${unit}`}
                aria-hidden
              >
                {series.map((s) => {
                  const v = r.values[s.key] ?? 0;
                  if (v <= 0) return null;
                  return (
                    <span
                      key={s.key}
                      className="h-full first:rounded-l-full last:rounded-r-full"
                      style={{ width: `${(v / top) * 100}%`, backgroundColor: s.color, minWidth: 3 }}
                    />
                  );
                })}
              </div>
              {r.detail ? <div className="col-span-2 text-xs text-muted-foreground">{r.detail}</div> : null}
            </li>
          );
        })}
      </ol>
      <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            {series.map((s) => (
              <th key={s.key} scope="col">
                {s.label} ({unit})
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.text}</th>
              {series.map((s) => (
                <td key={s.key}>{r.values[s.key] ?? 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Per-day columns (optionally stacked)                                */
/* ------------------------------------------------------------------ */

const dayFmt = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });

export function DailyColumns<T extends { day: string }>({
  series,
  days,
  value,
  unit,
  caption,
}: {
  series: Series[];
  days: T[];
  value: (d: T, key: string) => number;
  unit: string;
  caption: string;
}) {
  const totals = days.map((d) => series.reduce((s, x) => s + value(d, x.key), 0));
  const max = Math.max(1, ...totals);
  const grand = totals.reduce((a, b) => a + b, 0);
  if (!grand) return <EmptyChart>Nothing in this range yet.</EmptyChart>;
  const mid = days[Math.floor((days.length - 1) / 2)];
  return (
    <>
      <Legend series={series} />
      <div className="flex gap-2">
        <div className="flex h-32 flex-col justify-between text-[11px] leading-none text-muted-foreground tabular-nums" aria-hidden>
          <span>{nf.format(max)}</span>
          <span>0</span>
        </div>
        <div className="relative flex h-32 min-w-0 flex-1 items-end gap-[2px] border-b border-border" role="img" aria-label={`${caption}: ${grand} ${unit} over ${days.length} days`}>
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border" />
          {days.map((d, i) => {
            const t = totals[i];
            return (
              <div key={d.day} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end">
                {t ? (
                  <div className="flex w-full flex-col-reverse gap-[1px] overflow-hidden rounded-t-[3px]" style={{ height: `${Math.max(3, (t / max) * 100)}%` }}>
                    {series.map((s) => {
                      const v = value(d, s.key);
                      if (!v) return null;
                      return <span key={s.key} className="w-full opacity-90 group-hover:opacity-100" style={{ flexGrow: v, backgroundColor: s.color, minHeight: 2 }} />;
                    })}
                  </div>
                ) : (
                  <span className="h-[2px] w-full bg-muted" />
                )}
                <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 hidden -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-sm group-hover:block">
                  <div className="font-medium">{dayFmt(d.day)}</div>
                  {series.map((s) => (
                    <div key={s.key} className="flex items-center gap-1.5 tabular-nums">
                      <span aria-hidden className="inline-block size-2 rounded-[2px]" style={{ backgroundColor: s.color }} />
                      {series.length > 1 ? `${s.label}: ` : ""}
                      {nf.format(value(d, s.key))} {series.length > 1 ? "" : unit}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex justify-between pl-6 text-[11px] text-muted-foreground">
        <span>{days[0] ? dayFmt(days[0].day) : ""}</span>
        <span className="hidden sm:inline">{mid ? dayFmt(mid.day) : ""}</span>
        <span>{days.length ? dayFmt(days[days.length - 1].day) : ""}</span>
      </div>
      <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            {series.map((s) => (
              <th key={s.key} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              {series.map((s) => (
                <td key={s.key}>{value(d, s.key)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* A data table that scrolls inside its card                           */
/* ------------------------------------------------------------------ */

export function DataTable({ head, children, caption }: { head: ReactNode; children: ReactNode; caption: string }) {
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
      <table className="w-full min-w-[36rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">{head}</thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

export const TH = "px-3 py-2 font-medium whitespace-nowrap";
export const TD = "px-3 py-2 align-middle";
export const TDN = "px-3 py-2 text-right tabular-nums whitespace-nowrap";
