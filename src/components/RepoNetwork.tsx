/**
 * "Repos" on a phone's page: the phone's repos as a network, each one under
 * the repo it forked from (or was derived or ported from), up to the project
 * it started from. The phone's own repos are full rows (how they support the
 * phone, the maintainer, the best result, the repos they use); their
 * ancestors are slim rows. The tree draws at once from each repo's own
 * `based_on`, and fills in grandparents from GET /api/lineage.
 */
import { useEffect, useMemo, useState } from "react";
import { GitBranch, GitFork, Package } from "lucide-react";
import { Link, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAuth } from "@/components/auth";
import { SetMainRepo } from "@/components/SetMainRepo";
import { useAction } from "@/components/useAction";
import { ForkDialog } from "@/components/ForkDialog";
import { RepoPorting } from "@/components/PortingRecords";
import { AddRepoToPhone, ContinuePortButton, ThisIsMine } from "@/components/RepoClaim";
import { isDependency, isUnclaimed } from "@/components/ClaimCallout";
import { STATE_LABELS, VerifiedBadge } from "@/components/StatusBadge";
import { forkBranches, branchHref, forkHref } from "@/components/ReposTable";
import { MODE_LABELS, familyName, supportPhrase, supportersOf } from "@/components/repoInfo";
import { FORK_MODES, RELATION_LABELS, getLineage, updateFork, type Device, type Fork, type ForkMode, type Lineage, type SupportedBy } from "@/lib/client";
import { UsesGroups } from "@/components/UsesGroups";
import { cn } from "@/lib/utils";

/** The relations that place a repo under another; "uses" is shown as a chip instead. */
const TREE_RANK: Record<string, number> = { "fork-of": 0, "ported-from": 1, "derived-from": 2 };
const isRepo = (s: string) => /^[\w.-]+\/[\w.-]+$/.test(s);
const key = (s: string) => s.toLowerCase();

interface Edge {
  to: string;
  relation: string;
}

interface Node {
  repo: string;
  /** How it hangs under its parent, and the parent. */
  relation: string;
  parent?: string;
  children: Node[];
  /** On this phone: its support row and fork. */
  here?: SupportedBy;
  fork?: Fork;
  /** How many of this phone's repos are at or under it (roots with more go first). */
  weight: number;
}

const SUPPORT_TONE: Record<string, string> = {
  primary: "border-works/40 bg-works-soft text-works-fg",
  merged: "border-brand/40 bg-brand/10 text-brand",
  ported: "border-progress/40 bg-progress-soft text-progress-fg",
  claimed: "border-border bg-muted text-muted-foreground",
};

function RepoLinkText({ repo, href, strong }: { repo: string; href?: string; strong?: boolean }) {
  if (!isRepo(repo)) return <span className={cn("font-mono text-sm", strong && "font-semibold")}>{repo}</span>;
  const [owner, name] = repo.split("/");
  return (
    <a href={href ?? `https://github.com/${repo}`} target="_blank" rel="noopener noreferrer" className="min-w-0 font-mono text-sm break-all hover:underline">
      <span className="text-muted-foreground">{owner}/</span>
      <span className={cn(strong && "font-semibold")}>{name}</span>
    </a>
  );
}

function maintainerOf(f: Fork | undefined) {
  if (!f) return null;
  const list = f.maintainers?.length ? f.maintainers : f.maintainer && typeof f.maintainer === "object" ? [f.maintainer] : [];
  return list.length ? list : null;
}

function PhoneRepoRow({ node, device, editable }: { node: Node; device: Device; editable: boolean }) {
  const { user, canManageRepo } = useAuth();
  const router = useRouter();
  const record = (device.porting ?? []).find((p) => p.repo && key(p.repo) === key(node.repo));
  const s = node.here!;
  const f = node.fork;
  const people = maintainerOf(f);
  const best = s.best_result ?? f?.best_result;
  const branches = f ? forkBranches(f) : [];
  const uses = (f?.based_on ?? []).filter((b) => b.relation === "uses" || (!node.parent && s.kind === "upstream"));
  const kind = s.kind === "upstream" ? "Upstream" : s.kind === "standalone" ? "Standalone" : "Fork";
  const isMain = Boolean(s.is_main || (device.main_repo && key(device.main_repo) === key(s.repo)));
  const mode = s.mode || f?.mode || "native";
  const [changeMode, savingMode] = useAction(async (nextMode: ForkMode) => {
    const fid = s.fork_id ?? f?.id;
    if (!fid) return;
    await updateFork(fid, { mode: nextMode });
    toast.success(`${s.repo} mode set to ${MODE_LABELS[nextMode] ?? nextMode}`);
    await router.invalidate();
  });
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border bg-card px-3 py-2.5 text-card-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {s.kind === "upstream" ? <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <GitFork className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <RepoLinkText repo={s.repo} href={f ? forkHref(f) : undefined} strong />
        {isMain ? (
          <span className="inline-flex h-5 items-center rounded-full border border-works/40 bg-works-soft px-2 text-[11px] font-medium text-works-fg">
            Main repo
          </span>
        ) : null}
        <span className={cn("inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium", SUPPORT_TONE[s.support] ?? SUPPORT_TONE.claimed)}>
          {s.support === "claimed" && f?.device_slug === device.slug ? (people ? "This phone's port" : "Port for this phone") : supportPhrase(s.support, s.via)}
        </span>
        {mode && mode !== "native" ? (
          <span className="inline-flex h-5 items-center rounded-full border border-progress/40 bg-progress-soft px-2 text-[11px] font-medium text-progress-fg">
            {MODE_LABELS[mode] ?? mode}
          </span>
        ) : null}
        {f ? <VerifiedBadge verified={f.verified} /> : null}
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {user?.is_admin && (s.fork_id ?? f?.id) ? (
            <select
              aria-label={`Mode for ${s.repo}`}
              value={FORK_MODES.includes(mode as ForkMode) ? mode : "native"}
              disabled={savingMode}
              onChange={(e) => void changeMode(e.target.value as ForkMode)}
              className="h-6 rounded-md border bg-background px-1.5 text-xs text-foreground"
            >
              {FORK_MODES.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m] ?? m}
                </option>
              ))}
            </select>
          ) : null}
          {s.fork_id && s.fork_id !== device.result_fork_id ? (
            <Link to="/device/$slug" params={{ slug: device.slug }} search={isMain ? {} : { repo: s.repo }}
              className="inline-flex min-h-8 items-center px-1 text-xs font-medium underline underline-offset-4 pointer-coarse:min-h-11"
              aria-label={`View results for ${s.repo}`}>
              View results
            </Link>
          ) : s.fork_id ? <span className="text-xs">Viewing results</span> : null}
          {!isMain ? <SetMainRepo device={device} repo={s.repo} current={device.main_repo} /> : null}
          {f && isUnclaimed(f) && !isDependency(f) ? (
            <ThisIsMine repo={s.repo} device={device.slug} devices={[{ slug: device.slug, name: device.name }]} label="Claim" />
          ) : null}
          {f && (canManageRepo(f.repo) || (editable && f.device_slug === device.slug)) ? <ForkDialog deviceSlug={device.slug} fork={f} /> : null}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          {node.parent ? (
            <>
              {RELATION_LABELS[node.relation] ?? node.relation} <span className="font-mono text-foreground">{node.parent}</span>
            </>
          ) : (
            kind
          )}
        </span>
        {s.fork_id ? <span className="tabular-nums">
          {s.status ? STATE_LABELS[s.status] + " · " : ""}
          {s.works || s.in_progress || s.broken ? `${s.works} working · ${s.in_progress} in progress · ${s.broken} broken` : "No areas tested"}
        </span> : null}
        {f?.base_project ? <span>{familyName(f.base_project)}</span> : null}
        {people ? (
          <span>
            by{" "}
            {people.map((p, i) => (
              <span key={p.id}>
                {i ? ", " : ""}
                <Link to="/u/$id" params={{ id: p.github_login || String(p.id) }} className="text-foreground underline-offset-4 hover:underline">
                  {p.github_login ? `@${p.github_login}` : p.display_name}
                </Link>
              </span>
            ))}
          </span>
        ) : f ? (
          <span>unclaimed</span>
        ) : null}
        {branches.length ? (
          <span className="flex items-center gap-1">
            <GitBranch className="size-3" aria-hidden />
            {branches.slice(0, 3).map((b, i) => (
              <a key={b} href={branchHref(f!, b)} target="_blank" rel="noopener noreferrer" className="font-mono hover:text-foreground hover:underline">
                {i ? ", " : ""}
                {b}
              </a>
            ))}
          </span>
        ) : null}
      </div>
      {best ? <p className="line-clamp-2 text-sm break-words">{best}</p> : s.note ? <p className="text-sm break-words text-muted-foreground">{s.note}</p> : null}
      {record ? <RepoPorting r={record} editable={isMain ? editable : canManageRepo(s.repo)} /> : null}
      <UsesGroups uses={uses} />
    </div>
  );
}

function Branch({ nodes, device, editable, depth }: { nodes: Node[]; device: Device; editable: boolean; depth: number }) {
  return (
    <ul className={cn("flex flex-col gap-2", depth > 0 && "ml-3 border-l pl-5")}>
      {nodes.map((n) => (
        <li
          key={n.repo}
          className={cn(
            "relative flex flex-col gap-2",
            depth > 0 && "before:absolute before:top-[1.1rem] before:-left-5 before:w-4 before:border-t before:border-border",
          )}
        >
          {n.here ? (
            <PhoneRepoRow node={n} device={device} editable={editable} />
          ) : (
            <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 py-1">
              <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <RepoLinkText repo={n.repo} />
              <span className="text-xs text-muted-foreground">
                {depth === 0 ? "upstream" : (RELATION_LABELS[n.relation] ?? n.relation).toLowerCase()}
              </span>
            </div>
          )}
          {n.children.length ? <Branch nodes={n.children} device={device} editable={editable} depth={depth + 1} /> : null}
        </li>
      ))}
    </ul>
  );
}

export function RepoNetwork({ device, editable }: { device: Device; editable: boolean }) {
  const supporters = useMemo(() => supportersOf(device), [device]);
  const forks = useMemo(() => new Map(device.forks.map((f) => [key(f.repo), f])), [device.forks]);
  const [lineage, setLineage] = useState<Lineage | null>(null);
  useEffect(() => {
    let live = true;
    getLineage().then((l) => live && setLineage(l), () => {});
    return () => {
      live = false;
    };
  }, []);

  const roots = useMemo(() => {
    // Parent edges: the repo's own based_on first, then the full lineage graph.
    const parents = new Map<string, Edge[]>();
    const add = (from: string, to: string, relation: string) => {
      if (!(relation in TREE_RANK) || key(from) === key(to)) return;
      const list = parents.get(key(from)) ?? [];
      if (!list.some((e) => key(e.to) === key(to))) list.push({ to, relation });
      parents.set(key(from), list);
    };
    for (const f of device.forks) for (const b of f.based_on ?? []) add(f.repo, b.base, b.relation);
    for (const e of lineage?.edges ?? []) add(e.from, e.to, e.relation);
    const parentOf = (repo: string) =>
      [...(parents.get(key(repo)) ?? [])].sort((a, b) => (TREE_RANK[a.relation] ?? 9) - (TREE_RANK[b.relation] ?? 9))[0];

    const nodes = new Map<string, Node>();
    const node = (repo: string) => {
      let n = nodes.get(key(repo));
      if (!n) nodes.set(key(repo), (n = { repo, relation: "", children: [], weight: 0 }));
      return n;
    };
    const parentKey = new Map<string, string>();
    for (const s of supporters) {
      const n = node(s.repo);
      n.here = s;
      n.fork = forks.get(key(s.repo));
      // Upstream project repos (e.g. akshaynexus/OneiOS) are roots themselves; never hang them under a ported-from credit.
      if (s.kind === "upstream" || n.fork?.kind === "upstream") continue;
      // Walk up to the project it started from (at most 6 steps, no loops).
      let cur = s.repo;
      const seen = new Set([key(cur)]);
      for (let i = 0; i < 6; i++) {
        if (i > 0 && forks.get(key(cur))?.kind === "upstream") break;
        const p = parentOf(cur);
        if (!p || seen.has(key(p.to))) break;
        seen.add(key(p.to));
        const child = node(cur);
        if (!parentKey.has(key(cur))) {
          child.relation = p.relation;
          child.parent = p.to;
          parentKey.set(key(cur), key(p.to));
        }
        node(p.to);
        cur = p.to;
      }
    }
    for (const [c, p] of parentKey) {
      const parent = nodes.get(p)!;
      const child = nodes.get(c)!;
      if (!parent.children.includes(child)) parent.children.push(child);
    }
    const weigh = (n: Node): number => (n.weight = (n.here ? 1 : 0) + n.children.reduce((s, c) => s + weigh(c), 0));
    // Device's main repo first, then primary/merged/ported/claimed; emulator repos sort after native repos.
    const mainKey = device.main_repo ? key(device.main_repo) : null;
    const RANK: Record<string, number> = { primary: 0, merged: 1, ported: 2, claimed: 3 };
    const nodeRank = (n: Node): number => {
      if (!n.here) return 9;
      if (n.here.is_main || (mainKey !== null && key(n.repo) === mainKey)) return -1;
      const base = RANK[n.here.support] ?? 4;
      const mode = n.here.mode || n.fork?.mode || "native";
      return mode !== "native" ? base + 5 : base;
    };
    const best = (n: Node): number => Math.min(nodeRank(n), ...n.children.map(best));
    const order = (list: Node[]) => {
      list.sort((a, b) => best(a) - best(b) || b.weight - a.weight || a.repo.localeCompare(b.repo));
      for (const n of list) order(n.children);
      return list;
    };
    const top = [...nodes.values()].filter((n) => !parentKey.has(key(n.repo)));
    top.forEach(weigh);
    return order(top);
  }, [supporters, forks, device.forks, device.main_repo, lineage]);

  // Porting records of repos that are not in the tree (e.g. a framework's in-tree board).
  const loose = (device.porting ?? []).filter((p) => !p.repo || !supporters.some((s) => key(s.repo) === key(p.repo)));
  const count = supporters.length;
  const upstream = supporters.filter((s) => s.kind === "upstream").length;
  return (
    <section aria-labelledby="repos-heading" className="flex scroll-mt-20 flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 id="repos-heading" className="text-base font-semibold">
            Repos <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
          </h2>
          {count ? (
            <span className="truncate text-xs text-muted-foreground">
              {roots.length === 1 ? "one family" : `${roots.length} families`}
              {upstream ? `, ${upstream} upstream repo${upstream === 1 ? "" : "s"}` : ""}
            </span>
          ) : null}
        </div>
        <span className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {count ? (
            <ContinuePortButton
              device={device.slug}
              deviceName={device.name}
              repo={device.result_repo ?? device.main_repo ?? (supporters.find((s) => s.support === "primary") ?? supporters[0])?.repo}
              soc={device.soc}
              gpu={device.gpu}
              base={device.family || device.base}
            />
          ) : null}
          <AddRepoToPhone device={{ slug: device.slug, name: device.name }} />
          {editable ? <ForkDialog deviceSlug={device.slug} /> : null}
        </span>
      </div>
      {count === 0 ? (
        <p className="rounded-[14px] border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No repo for this phone yet.</p>
      ) : (
        <div className="flex flex-col gap-3 rounded-[14px] border bg-muted/20 p-3 sm:p-4">
          <Branch nodes={roots} device={device} editable={editable} depth={0} />
          {loose.length ? (
            <div className="flex flex-col gap-2 border-t pt-3">
              {loose.map((r) => (
                <div key={r.key} className="flex min-w-0 flex-col gap-1">
                  <span className="font-mono text-xs text-muted-foreground">{r.repo || r.record}</span>
                  <RepoPorting r={r} editable={editable && !r.repo} />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

