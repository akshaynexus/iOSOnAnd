import { useMemo } from "react";
import type { BasedOn } from "@/lib/client";
import { groupUses, shortUseRole } from "@/lib/repoUses";
import { cn } from "@/lib/utils";

const isRepo = (s: string) => /^[\w.-]+\/[\w.-]+$/.test(s);

function UseChip({ u }: { u: BasedOn }) {
  const href = u.base_repo_url ?? (isRepo(u.base) ? `https://github.com/${u.base}` : undefined);
  const slash = u.base.indexOf("/");
  const label =
    slash > 0 ? (
      <>
        <span className="text-muted-foreground">{u.base.slice(0, slash + 1)}</span>
        <span>{u.base.slice(slash + 1)}</span>
      </>
    ) : (
      u.base
    );
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={shortUseRole(u.note)}
      className="inline-flex h-6 items-center rounded-md border bg-background px-2 font-mono text-xs transition-colors hover:bg-muted"
    >
      {label}
    </a>
  );
}

/** Organized `uses` dependencies: inline when few, grouped by functional layer when 4+. */
export function UsesGroups({ uses, compact = false }: { uses: BasedOn[]; compact?: boolean }) {
  const groups = useMemo(() => groupUses(uses), [uses]);
  if (!uses.length) return null;
  if (uses.length <= 3) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">Uses</span>
        {uses.map((u) => (
          <UseChip key={u.base} u={u} />
        ))}
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col gap-1.5 text-xs", !compact && "mt-1 border-t pt-2")}>
      {!compact && (
        <div className="flex items-baseline justify-between gap-2 text-muted-foreground">
          <span className="font-medium text-foreground">Uses</span>
          <span className="tabular-nums">{uses.length} repos</span>
        </div>
      )}
      <dl className="grid gap-y-1.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-x-3">
        {groups.map((g) => (
          <div key={g.category} className="contents">
            <dt className="flex items-center text-[11px] font-medium text-muted-foreground sm:h-6">
              {g.category}
            </dt>
            <dd className="flex min-w-0 flex-wrap gap-1.5">
              {g.items.map((u) => (
                <UseChip key={u.base} u={u} />
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
