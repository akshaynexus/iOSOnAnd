import { ListRows, Loading } from "@/components/Shimmer";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useMatch, useRouter } from "@tanstack/react-router";
import {
  Activity,
  BadgeCheck,
  ChevronDown,
  CircleDot,
  GitFork,
  Image as ImageIcon,
  ListFilter,
  Newspaper,
  RefreshCw,
  Smartphone,
  UserRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/Field";
import { useAuth } from "@/components/auth";
import { useAction } from "@/components/useAction";
import { InfiniteSentinel } from "@/components/InfiniteSentinel";
import { Reveal, withViewTransition } from "@/components/motion";
import { MediaUpdateCard } from "@/components/DeviceUpdates";
import { StateLabel } from "@/components/StatusBadge";
import { LinkedText, SourceLink } from "@/components/SourceLink";
import {
  FILTER_OF,
  classifyChange,
  dayKey,
  dayLabel,
  groupBy,
  parseNote,
  parseStatusChange,
  weekKey,
  weekLabel,
  type ChangeFilter,
  type ChangeKind,
  type NoteRepo,
} from "@/components/feedParse";
import { USE_CATEGORIES, classifyUse } from "@/lib/repoUses";
import {
  FEED_PAGE,
  addPost,
  listChangelogPage,
  listPostsPage,
  type AreaState,
  type ChangelogEntry,
  type DeviceUpdate,
  type Page,
  type Post,
} from "@/lib/client";
import { cn, formatDate, relativeTime } from "@/lib/utils";

function AddPostDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [published, setPublished] = useState("");
  const [note, setNote] = useState("");
  const [save, saving] = useAction(async () => {
    await addPost({ title: title.trim(), url: url.trim(), published: published || undefined, note });
    toast.success("Post added");
    setTitle("");
    setUrl("");
    setPublished("");
    setNote("");
    setOpen(false);
    await router.invalidate();
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    void save();
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm">Add post</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add post</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field id="post-title" label="Title">
            <Input id="post-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </Field>
          <Field id="post-url" label="URL">
            <Input
              id="post-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.reddit.com/r/..."
              required
            />
          </Field>
          <Field id="post-published" label="Published" hint="Leave empty for today">
            <Input
              id="post-published"
              type="date"
              value={published}
              onChange={(e) => setPublished(e.target.value)}
            />
          </Field>
          <Field id="post-note" label="Note">
            <Input id="post-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? "Adding" : "Add post"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Paging ---------- */

/** Merge a fetched page into the list (by id); returns the list and how many were new. */
function merge<T extends { id: number }>(list: T[], page: T[]): [T[], number] {
  const seen = new Set(list.map((x) => x.id));
  const fresh = page.filter((x) => !seen.has(x.id));
  return [[...list, ...fresh], fresh.length];
}

/** A feed that starts with the loader's first page and loads the rest on demand. */
function usePaged<T extends { id: number }>(
  first: T[],
  firstNext: number | null,
  load: (offset: number) => Promise<Page<T>>,
) {
  const [items, setItems] = useState(first);
  const [next, setNext] = useState<number | null>(firstNext);
  useEffect(() => {
    setItems(first);
    setNext(firstNext);
  }, [first, firstNext]);
  const [more, loading] = useAction(async () => {
    if (next === null) return;
    const page = await load(next);
    const [merged, fresh] = merge(items, page.items);
    setItems(merged);
    // An API that ignores offset sends the same rows again: stop there.
    setNext(fresh === 0 ? null : page.next);
  });
  return { items, next, more, loading };
}

type Feed = { items: unknown[]; next: number | null; more: () => Promise<boolean>; loading: boolean };

/** The end of a feed: the infinite-scroll marker while more remains, else the count. */
function FeedEnd({ feed, total, paused, onResume }: { feed: Feed; total?: number; paused?: boolean; onResume?: () => void }) {
  const count = feed.items.length;
  if (feed.next === null) {
    return (
      <p className="py-2 text-center text-xs text-muted-foreground tabular-nums">
        {total && total > count ? `${count} of ${total}` : `All ${count} shown`}
      </p>
    );
  }
  if (paused) {
    return (
      <div className="flex flex-col items-center gap-1 py-2">
        <Button variant="outline" className="pointer-coarse:h-11" onClick={onResume} disabled={feed.loading}>
          {feed.loading ? "Loading" : "Load older entries"}
        </Button>
        <p className="text-xs text-muted-foreground tabular-nums">
          {count} of {total ?? count} loaded
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center">
      {feed.loading ? <Loading label="Loading more updates" className="w-full"><ListRows avatar className="border-0" /></Loading> : null}
      <InfiniteSentinel
        count={count}
        total={total ?? count}
        onMore={() => {
          if (!feed.loading) void feed.more();
        }}
      />
    </div>
  );
}

/* ---------- Lookups from the home page's data ---------- */

interface Lookups {
  deviceName: (slug: string) => string | undefined;
  deviceByName: (name: string) => string | undefined;
  areaName: (slug: string) => string | undefined;
  useCategory: (repo: string, target: string, explicitCategory?: string | null) => string;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Device, area and repo-lineage lookups from the home page's loader (empty elsewhere). */
function useLookups(): Lookups {
  const data = useMatch({ from: "/", shouldThrow: false })?.loaderData;
  const devices = data?.devices;
  const areas = data?.areas;
  const forks = data?.forks;
  return useMemo(() => {
    const names = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const d of devices ?? []) {
      names.set(d.slug, d.name);
      byName.set(norm(d.name), d.slug);
      byName.set(norm(d.slug), d.slug);
    }
    const areaNames = new Map((areas ?? []).map((a) => [a.slug, a.name]));
    const lineageByKey = new Map<string, { note: string; category?: string | null }>();
    for (const f of forks ?? []) {
      const repoKey = f.repo.toLowerCase();
      for (const b of f.based_on ?? []) {
        lineageByKey.set(`${repoKey}\0${b.base.toLowerCase()}`, { note: b.note ?? "", category: b.category });
      }
    }
    return {
      deviceName: (slug) => names.get(slug),
      deviceByName: (name) => {
        const n = norm(name ?? "");
        if (!n) return undefined;
        const exact = byName.get(n);
        if (exact) return exact;
        // "Mi 10T" for "Xiaomi Mi 10T": only when exactly one device ends with it.
        const ends = (devices ?? []).filter((d) => norm(d.name).endsWith(` ${n}`));
        return ends.length === 1 ? ends[0].slug : undefined;
      },
      areaName: (slug) => areaNames.get(slug),
      useCategory: (repo, target, explicitCategory) => {
        const meta = lineageByKey.get(`${repo.toLowerCase()}\0${target.toLowerCase()}`);
        return classifyUse({
          base: target,
          note: meta?.note ?? "",
          category: explicitCategory ?? meta?.category ?? undefined,
        });
      },
    };
  }, [devices, areas, forks]);
}

/* ---------- Shared pieces ---------- */

const CHIP =
  "relative inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-full border bg-background px-2 text-xs whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-8 pointer-coarse:px-2.5 pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:-inset-y-1.5";

/** An inline text link with a 44px tap area on touch screens (vertical padding does not move the line). */
const INLINE_LINK = "rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3";

function When({ value }: { value: string }) {
  return (
    <time dateTime={value} title={formatDate(value)} suppressHydrationWarning>
      {relativeTime(value) || formatDate(value)}
    </time>
  );
}

/** A day or week: its label flush with the page title, the count on the right. */
function GroupHeading({ id, count, unit, children }: { id: string; count: number; unit: [string, string]; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 id={id} className="text-sm font-semibold" suppressHydrationWarning>
        {children}
      </h2>
      <span className="text-xs text-muted-foreground tabular-nums">
        {count} {count === 1 ? unit[0] : unit[1]}
      </span>
    </div>
  );
}

/* ---------- Updates (Reddit posts) ---------- */

/** /api/posts sends the preview image too (migration 0007); the client type does not list it yet. */
type FeedPost = Post & { image_url?: string | null; image_width?: number | null; image_height?: number | null };

function repoHref(r: NoteRepo): string {
  const base = `https://github.com/${r.repo}`;
  return r.branch ? `${base}/tree/${r.branch.split("/").map(encodeURIComponent).join("/")}` : base;
}

/** The post's preview at a fixed size, so every row lines up; nothing when it has none. */
function PostThumb({ post }: { post: FeedPost }) {
  const [failed, setFailed] = useState(false);
  if (!post.image_url || failed) return null;
  return (
    <a
      href={post.url}
      target="_blank"
      rel="noopener noreferrer"
      tabIndex={-1}
      aria-hidden
      className="block h-[4.5rem] w-24 shrink-0 overflow-hidden rounded-lg border bg-muted sm:h-24 sm:w-32"
    >
      <img
        src={post.image_url}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="size-full object-cover"
      />
    </a>
  );
}

function PostRow({ post, look }: { post: FeedPost; look: Lookups }) {
  const note = useMemo(() => parseNote(post.note ?? "", look.deviceByName), [post.note, look]);
  const phones = note.phones.filter((p) => p.slug);
  return (
    <article className="flex min-w-0 items-start gap-4 px-4 py-4 sm:px-5">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h3 className="text-[15px] leading-snug font-semibold break-words">
          <a href={post.url} target="_blank" rel="noopener noreferrer" className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {post.title}
            <span className="sr-only"> (opens Reddit)</span>
          </a>
        </h3>
        <p className="text-xs text-muted-foreground">
          <When value={post.published} />
          {note.flair ? <span> · {note.flair}</span> : null}
        </p>
        {note.text ? <p className="line-clamp-2 text-sm break-words text-muted-foreground">{note.text}</p> : null}
        {phones.length + note.repos.length > 0 ? (
          <ul className="flex min-w-0 flex-wrap gap-1.5 pt-0.5 pointer-coarse:gap-2" aria-label="Phones and repos">
            {phones.map((p) => (
              <li key={`d-${p.slug}`} className="min-w-0 max-w-full">
                <Link to="/device/$slug" params={{ slug: p.slug! }} className={CHIP}>
                  <Smartphone className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{look.deviceName(p.slug!) ?? p.name}</span>
                </Link>
              </li>
            ))}
            {note.repos.map((r) => (
              <li key={`r-${r.repo}-${r.branch ?? ""}`} className="min-w-0 max-w-full">
                <a href={repoHref(r)} target="_blank" rel="noopener noreferrer" title={r.branch ? `${r.repo}, branch ${r.branch}` : r.repo} className={CHIP}>
                  <GitFork className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate font-mono">
                    {r.repo}
                    {r.branch ? <span className="text-muted-foreground"> @{r.branch}</span> : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <PostThumb post={post} />
    </article>
  );
}

const byPublished = (a: FeedPost, b: FeedPost) => (a.published < b.published ? 1 : a.published > b.published ? -1 : 0);

export function PostsFeed({ posts, next, total }: { posts: Post[]; next: number | null; total?: number }) {
  const { canPost } = useAuth();
  const look = useLookups();
  const feed = usePaged(posts, next, (offset) => listPostsPage(offset, FEED_PAGE));
  const weeks = useMemo(
    () =>
      groupBy(feed.items as FeedPost[], (p) => weekKey(p.published)).map((g) => ({
        ...g,
        items: [...g.items].sort(byPublished),
      })),
    [feed.items],
  );
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {canPost ? (
        <div className="-mt-2 flex justify-end">
          <AddPostDialog />
        </div>
      ) : null}
      {feed.items.length === 0 ? (
        <div className="rounded-[14px] border border-dashed px-4 py-10 text-center">
          <p className="font-medium">No Reddit posts tracked yet</p>
          {canPost ? null : <p className="mt-1 text-muted-foreground">Maintainers and admins add posts here.</p>}
        </div>
      ) : (
        <>
          {weeks.map((g) => (
            <section key={g.key || "undated"} aria-labelledby={`posts-${g.key}`} className="flex min-w-0 flex-col gap-3">
              <GroupHeading id={`posts-${g.key}`} count={g.items.length} unit={["post", "posts"]}>
                {weekLabel(g.key)}
              </GroupHeading>
              <ul className="min-w-0 divide-y overflow-hidden rounded-[14px] border bg-card text-card-foreground">
                {g.items.map((p) => (
                  <Reveal as="li" key={p.id} className="min-w-0">
                    <PostRow post={p} look={look} />
                  </Reveal>
                ))}
              </ul>
            </section>
          ))}
          <FeedEnd feed={feed} total={total} />
        </>
      )}
    </div>
  );
}

/* ---------- Changelog ---------- */

const KIND_ICON: Record<ChangeKind, LucideIcon> = {
  status: Activity,
  device: Smartphone,
  repo: GitFork,
  claim: BadgeCheck,
  sync: RefreshCw,
  post: Newspaper,
  account: UserRound,
  other: CircleDot,
};

const KIND_LABEL: Record<ChangeKind, string> = {
  status: "Status change",
  device: "Device change",
  repo: "Repo change",
  claim: "Claim",
  sync: "Sync",
  post: "Reddit post",
  account: "Account",
  other: "Change",
};

const FILTERS: Array<[ChangeFilter, string, LucideIcon]> = [
  ["all", "All", ListFilter],
  ["status", "Status", Activity],
  ["device", "Devices", Smartphone],
  ["repo", "Repos", GitFork],
  ["claim", "Claims", BadgeCheck],
  ["sync", "Syncs", RefreshCw],
];

const EMPTY_FILTER: Record<ChangeFilter, string> = {
  all: "No changes yet.",
  status: "No status changes loaded yet.",
  device: "No device changes loaded yet.",
  repo: "No repo changes loaded yet.",
  claim: "No claims loaded yet.",
  sync: "No syncs loaded yet.",
};

function matches(filter: ChangeFilter, c: ChangelogEntry): boolean {
  return filter === "all" || FILTER_OF[classifyChange(c.summary)] === filter;
}

function FilterBar({ value, onChange }: { value: ChangeFilter; onChange: (f: ChangeFilter) => void }) {
  return (
    <div role="group" aria-label="Show" className="grid grid-cols-3 rounded-md border p-0.5 sm:inline-flex sm:self-start">
      {FILTERS.map(([v, label, Icon]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "inline-flex h-7 min-w-0 items-center justify-center gap-1.5 rounded px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:px-3",
            value === v ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

const TOKEN = /(https?:\/\/[^\s),]+)|([A-Za-z0-9][\w.-]*\/[A-Za-z0-9_.-]*[A-Za-z0-9_-])|([a-z0-9][a-z0-9-]*)/g;

/** A summary with its URLs, repos and tracked device slugs as links; the rest as text. */
function RichSummary({ text, kind, look }: { text: string; kind: ChangeKind; look: Lookups }) {
  const out: ReactNode[] = [];
  let last = 0;
  const linkRepos = kind === "repo" || kind === "claim" || kind === "sync";
  const linkDevices = kind !== "post" && kind !== "account";
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    let node: ReactNode = null;
    if (m[1]) node = <SourceLink source={m[1]} />;
    else if (m[2] && linkRepos && !/^r\//i.test(m[2]) && !/\(s\)$/.test(m[2])) {
      node = (
        <a href={`https://github.com/${m[2]}`} target="_blank" rel="noopener noreferrer" className={cn(INLINE_LINK, "break-all")}>
          {m[2]}
        </a>
      );
    } else if (m[3] && linkDevices && at > 0 && look.deviceName(m[3]) && !/^device \S+ removed/.test(text)) {
      node = (
        <Link to="/device/$slug" params={{ slug: m[3] }} title={look.deviceName(m[3])} className={INLINE_LINK}>
          {m[3]}
        </Link>
      );
    }
    if (!node) continue;
    if (at > last) out.push(text.slice(last, at));
    out.push(<Fragment key={at}>{node}</Fragment>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <p className="min-w-0 text-sm break-words">{out}</p>;
}

interface LineageItem {
  relation: "uses" | "fork-of" | "ported-from";
  target: string;
  explicitCategory?: string | null;
}

/** Parse "repo OWNER/REPO uses|fork-of|ported-from [(cat)] TARGET[, ...]" changelog lines. */
function parseLineageChange(summary: string): { repo: string; items: LineageItem[] } | null {
  const m = /^repo\s+(\S+)\s+(uses|fork-of|ported-from)(?:\s+\(([^)]+)\))?\s+(.+)$/i.exec(summary.trim());
  if (!m) return null;
  const repo = m[1];
  const relation = m[2].toLowerCase() as LineageItem["relation"];
  const explicitCategory = m[3]?.trim() || null;
  const rawTargets = m[4].replace(/\s*\(\+\d+\)\s*$/, "");
  const targets = rawTargets
    .split(/\s*,\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!targets.length) return null;
  return {
    repo,
    items: targets.map((target) => ({ relation, target, explicitCategory })),
  };
}

interface ClaimBatch {
  repo: string;
  device?: string;
  deviceName?: string;
  addedDevice: boolean;
  addedRepo: boolean;
  maintainer?: string;
}

/** Parse repo-claim changelog lines written together when a user claims a repo for a phone. */
function parseClaimChange(summary: string): ClaimBatch | null {
  const s = summary.trim();
  let m = /^repo\s+(\S+)\s+maintained by\s+(@?\S+)(?:\s*\([^)]*maintains\s+([a-z0-9-]+)[^)]*\))?/i.exec(s);
  if (m) {
    return { repo: m[1], maintainer: m[2], device: m[3], addedDevice: false, addedRepo: false };
  }
  m = /^fork\s+(\S+)\s+added for\s+([a-z0-9-]+)\s*\(repo claim\)$/i.exec(s);
  if (m) {
    return { repo: m[1], device: m[2], addedDevice: false, addedRepo: true };
  }
  m = /^device\s+([a-z0-9-]+)\s+\(([^)]+)\)\s+added with the claim of\s+(\S+)$/i.exec(s);
  if (m) {
    return { repo: m[3], device: m[1], deviceName: m[2], addedDevice: true, addedRepo: false };
  }
  m = /^repo\s+(\S+)\s+supports\s+([a-z0-9-]+)\s*\(claimed\)$/i.exec(s);
  if (m) {
    return { repo: m[1], device: m[2], addedDevice: false, addedRepo: true };
  }
  return null;
}

/** One row of the log: an entry, a batch of status writes, a grouped repo dependency batch, or a grouped repo claim. */
interface LogRow {
  key: string;
  kind: ChangeKind;
  who: string;
  created: string;
  entry: ChangelogEntry;
  /** Status writes merged into this row (one phone, one person, within 6 hours). */
  batch?: { device: string; items: Array<{ area: string; state: string; detail: string }> };
  /** Repo lineage/dependency writes merged into this row (one repo, one person, within 6 hours). */
  lineage?: { repo: string; items: LineageItem[] };
  /** Repo-claim writes merged into this row (one repo, one person, within 6 hours). */
  claim?: ClaimBatch;
  /** The same change repeated back to back (a script importing one at a time): shown once with ×N. */
  repeat?: number;
}

const REPEAT_WINDOW_MS = 6 * 60 * 60 * 1000;

const BATCH_WINDOW_MS = 6 * 60 * 60 * 1000;
const ms = (iso: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`) || 0;

/** Merge runs of status writes, repo dependency/reference writes, and repo-claim writes from the same user within 6 hours. */
function toRows(entries: ChangelogEntry[]): LogRow[] {
  const rows: LogRow[] = [];
  for (const e of entries) {
    const kind = classifyChange(e.summary);
    const st = kind === "status" ? parseStatusChange(e.summary) : null;
    const lin = !st ? parseLineageChange(e.summary) : null;
    const clm = !st && !lin ? parseClaimChange(e.summary) : null;
    const last = rows[rows.length - 1];
    if (
      !st &&
      !lin &&
      !clm &&
      last &&
      !last.batch &&
      !last.lineage &&
      !last.claim &&
      last.who === e.who &&
      last.entry.summary === e.summary &&
      Math.abs(ms(last.created) - ms(e.created)) <= REPEAT_WINDOW_MS
    ) {
      last.repeat = (last.repeat ?? 1) + 1;
      continue;
    }
    if (
      st &&
      last?.batch &&
      last.who === e.who &&
      last.batch.device === st.device &&
      Math.abs(ms(last.created) - ms(e.created)) <= BATCH_WINDOW_MS
    ) {
      // Entries are newest-first: if the same area was edited twice in one window, keep the newest state.
      if (!last.batch.items.some((i) => i.area === st.area)) {
        last.batch.items.push({ area: st.area, state: st.state, detail: st.detail });
      }
      continue;
    }
    if (
      lin &&
      last?.lineage &&
      last.who === e.who &&
      last.lineage.repo.toLowerCase() === lin.repo.toLowerCase() &&
      Math.abs(ms(last.created) - ms(e.created)) <= BATCH_WINDOW_MS
    ) {
      for (const item of lin.items) {
        if (
          !last.lineage.items.some(
            (x) => x.target.toLowerCase() === item.target.toLowerCase() && x.relation === item.relation,
          )
        ) {
          last.lineage.items.push(item);
        }
      }
      continue;
    }
    if (
      clm &&
      last?.claim &&
      last.who === e.who &&
      last.claim.repo.toLowerCase() === clm.repo.toLowerCase() &&
      Math.abs(ms(last.created) - ms(e.created)) <= BATCH_WINDOW_MS
    ) {
      last.claim.addedDevice = last.claim.addedDevice || clm.addedDevice;
      last.claim.addedRepo = last.claim.addedRepo || clm.addedRepo;
      if (!last.claim.device && clm.device) last.claim.device = clm.device;
      if (!last.claim.deviceName && clm.deviceName) last.claim.deviceName = clm.deviceName;
      if (!last.claim.maintainer && clm.maintainer) last.claim.maintainer = clm.maintainer;
      continue;
    }
    rows.push({
      key: `c${e.id}`,
      kind,
      who: e.who,
      created: e.created,
      entry: e,
      batch: st ? { device: st.device, items: [{ area: st.area, state: st.state, detail: st.detail }] } : undefined,
      lineage: lin ? { repo: lin.repo, items: [...lin.items] } : undefined,
      claim: clm ?? undefined,
    });
  }
  return rows;
}

/** "[macOS 27.2] ..." in front of a detail names the system the change was on. */
function splitTag(detail: string): { tag: string; text: string } {
  const m = /^\[([^\]]{1,40})\]\s*/.exec(detail);
  return m ? { tag: m[1], text: detail.slice(m[0].length) } : { tag: "", text: detail };
}

function AreaWithState({ area, state, look }: { area: string; state: string; look: Lookups }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span className="text-muted-foreground">{look.areaName(area) ?? area}</span>
      <StateLabel state={state as AreaState} className="text-sm" />
    </span>
  );
}

const LINEAGE_GROUP_ORDER = ["Fork of", "Ported from", ...USE_CATEGORIES] as const;

function LineageRowBody({ lineage, look }: { lineage: NonNullable<LogRow["lineage"]>; look: Lookups }) {
  const buckets = new Map<string, string[]>();
  for (const item of lineage.items) {
    const cat =
      item.relation === "fork-of"
        ? "Fork of"
        : item.relation === "ported-from"
          ? "Ported from"
          : look.useCategory(lineage.repo, item.target, item.explicitCategory);
    const list = buckets.get(cat);
    if (list) list.push(item.target);
    else buckets.set(cat, [item.target]);
  }
  const ordered = LINEAGE_GROUP_ORDER.flatMap((cat) => {
    const targets = buckets.get(cat);
    return targets?.length ? [{ cat, targets }] : [];
  });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <a
          href={`https://github.com/${lineage.repo}`}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(INLINE_LINK, "break-words")}
        >
          {lineage.repo}
        </a>
        <span className="text-xs text-muted-foreground tabular-nums">
          {lineage.items.length === 1 ? "1 dependency" : `${lineage.items.length} dependencies`}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {ordered.map(({ cat, targets }) => (
          <div key={cat} className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="min-w-[5.5rem] shrink-0 text-muted-foreground">{cat}</span>
            {targets.map((t) => (
              <a
                key={t}
                href={`https://github.com/${t}`}
                target="_blank"
                rel="noopener noreferrer"
                title={t}
                className="inline-flex items-center rounded-md border bg-muted/30 px-2 py-0.5 font-medium text-foreground transition-colors hover:bg-muted"
              >
                {t}
              </a>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function ClaimRowBody({ claim, look }: { claim: ClaimBatch; look: Lookups }) {
  const devName = claim.device ? look.deviceName(claim.device) ?? claim.deviceName ?? claim.device : claim.deviceName;
  const tags: string[] = [];
  if (claim.addedDevice) tags.push("Added device");
  if (claim.addedRepo) tags.push("Added repo");
  if (claim.maintainer) tags.push(`Maintainer ${claim.maintainer}`);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
        <a
          href={`https://github.com/${claim.repo}`}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(INLINE_LINK, "break-words")}
        >
          {claim.repo}
        </a>
        {claim.device ? (
          <>
            <span className="text-muted-foreground">claimed for</span>
            <Link to="/device/$slug" params={{ slug: claim.device }} className={cn(INLINE_LINK, "break-words")}>
              {devName}
            </Link>
          </>
        ) : (
          <span className="text-muted-foreground">claimed</span>
        )}
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
          {tags.map((t) => (
            <span key={t} className="rounded-md border bg-muted/30 px-2 py-0.5">
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function RowBody({ row, look }: { row: LogRow; look: Lookups }) {
  const [expanded, setExpanded] = useState(false);
  if (row.lineage) return <LineageRowBody lineage={row.lineage} look={look} />;
  if (row.claim) return <ClaimRowBody claim={row.claim} look={look} />;
  if (!row.batch) return <RichSummary text={row.entry.summary} kind={row.kind} look={look} />;
  const { device, items } = row.batch;
  // Areas that share a detail (a sync writing several areas from one sentence) are listed together, the detail once.
  const groups: Array<{ tag: string; text: string; items: typeof items }> = [];
  for (const i of items) {
    const { tag, text } = splitTag(i.detail);
    const g = groups.find((x) => x.text === text && x.tag === tag);
    if (g) g.items.push(i);
    else groups.push({ tag, text, items: [i] });
  }
  const hasLongDetails = groups.length > 2 && groups.some((g) => g.text);
  const showDetails = !hasLongDetails || expanded;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link to="/device/$slug" params={{ slug: device }} className={cn(INLINE_LINK, "w-fit min-w-0 text-sm break-words")}>
          {look.deviceName(device) ?? device}
        </Link>
        <span className="text-xs text-muted-foreground tabular-nums">
          {items.length === 1 ? "1 area" : `${items.length} areas`}
        </span>
      </div>
      {!showDetails ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            {items.map((i) => (
              <span key={i.area} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-0.5 text-xs">
                <span className="text-muted-foreground">{look.areaName(i.area) ?? i.area}</span>
                <StateLabel state={i.state as AreaState} className="text-xs" />
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Show details ({groups.length})
            <ChevronDown className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <ul className="flex min-w-0 flex-col gap-2 text-sm">
            {groups.map((g, n) => (
              <li key={n} className="flex min-w-0 flex-col gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  {g.items.map((i) => (
                    <AreaWithState key={i.area} area={i.area} state={i.state} look={look} />
                  ))}
                  {g.tag ? <span className="text-xs text-muted-foreground">{g.tag}</span> : null}
                </span>
                {g.text ? (
                  <span className="min-w-0 text-xs break-words text-muted-foreground">
                    <LinkedText text={g.text} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {hasLongDetails && (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Hide details
              <ChevronDown className="size-3.5 rotate-180" aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface UserBurst {
  kind: "burst";
  key: string;
  who: string;
  created: string;
  rows: LogRow[];
}

type FeedBlock = UserBurst | { kind: "media"; key: string; created: string; update: DeviceUpdate };

/** Group consecutive changelog rows from the same user within 6 hours into one activity card. */
function groupUserBursts(rows: LogRow[]): UserBurst[] {
  const out: UserBurst[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    const lastRow = last?.rows[last.rows.length - 1];
    if (
      last &&
      r.who &&
      last.who === r.who &&
      lastRow &&
      Math.abs(ms(lastRow.created) - ms(r.created)) <= BATCH_WINDOW_MS
    ) {
      last.rows.push(r);
    } else {
      out.push({ kind: "burst", key: `b-${r.key}`, who: r.who, created: r.created, rows: [r] });
    }
  }
  return out;
}

function BurstCard({ burst, look }: { burst: UserBurst; look: Lookups }) {
  const [expanded, setExpanded] = useState(false);
  if (burst.rows.length === 1) {
    return (
      <div className="overflow-hidden rounded-lg border bg-card text-card-foreground">
        <ChangeRow row={burst.rows[0]} look={look} />
      </div>
    );
  }
  const COLLAPSE_AT = 4;
  const hiddenCount = burst.rows.length > COLLAPSE_AT && !expanded ? burst.rows.length - COLLAPSE_AT : 0;
  const visibleRows = hiddenCount > 0 ? burst.rows.slice(0, COLLAPSE_AT) : burst.rows;
  return (
    <div className="overflow-hidden rounded-lg border bg-card text-card-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/25 px-4 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">{burst.who || "Tracker"}</span>
          <span>·</span>
          <span className="tabular-nums">{burst.rows.length} updates</span>
        </div>
        <When value={burst.created} />
      </div>
      <div className="divide-y">
        {visibleRows.map((r) => (
          <ChangeRow key={r.key} row={r} look={look} />
        ))}
      </div>
      {burst.rows.length > COLLAPSE_AT && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-center gap-1.5 border-t bg-muted/15 px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/35 hover:text-foreground"
        >
          {expanded ? "Show fewer updates" : `Show ${hiddenCount} more ${hiddenCount === 1 ? "update" : "updates"}`}
          <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden />
        </button>
      )}
    </div>
  );
}

function ChangeRow({ row, look }: { row: LogRow; look: Lookups }) {
  const Icon = KIND_ICON[row.kind];
  return (
    <div className="grid min-w-0 grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 px-4 py-3 sm:grid-cols-[1.75rem_minmax(0,1fr)_9rem] sm:px-5">
      <span className="flex size-7 items-center justify-center rounded-md bg-muted text-muted-foreground" title={KIND_LABEL[row.kind]}>
        <Icon className="size-4" aria-hidden />
        <span className="sr-only">{KIND_LABEL[row.kind]}</span>
      </span>
      <div className="flex min-w-0 flex-col gap-1 pt-0.5">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <RowBody row={row} look={look} />
          </div>
          {row.repeat && row.repeat > 1 ? (
            <span className="mt-0.5 shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums" title={`${row.repeat} times in a row`}>
              ×{row.repeat}
            </span>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground sm:hidden">
          {row.who ? `${row.who} · ` : null}
          <When value={row.created} />
        </p>
      </div>
      <p className="hidden min-w-0 flex-col items-end pt-1 text-right text-xs text-muted-foreground sm:flex">
        <When value={row.created} />
        {row.who ? <span className="max-w-full truncate">{row.who}</span> : null}
      </p>
    </div>
  );
}

type FeedFilter = ChangeFilter | "photos";

/** Pages in a row that brought nothing for the filter before auto-loading stops. */
const MAX_MISSES = 8;

export function ChangelogFeed({
  changelog,
  next,
  total,
  deviceUpdates = [],
}: {
  changelog: ChangelogEntry[];
  next: number | null;
  total?: number;
  deviceUpdates?: DeviceUpdate[];
}) {
  const look = useLookups();
  const feed = usePaged(changelog, next, (offset) => listChangelogPage(offset, FEED_PAGE));
  const [filter, setFilter] = useState<FeedFilter>("all");

  const mediaUpdates = useMemo(() => deviceUpdates.filter((u) => u.media.length > 0), [deviceUpdates]);

  const shown = useMemo(() => {
    if (filter === "photos") return [];
    return feed.items.filter((c) => {
      if (!matches(filter, c)) return false;
      // Hide raw "update on <slug>: ..." or "added photo/video on <slug>" lines when a MediaUpdateCard renders them.
      const m = /^(?:update|added (?:photo|video|media)) on ([a-z0-9-]+)/i.exec(c.summary);
      if (m) {
        const slug = m[1].toLowerCase();
        const t = ms(c.created);
        if (mediaUpdates.some((u) => u.device_slug.toLowerCase() === slug && Math.abs(ms(u.created) - t) <= 120_000)) {
          return false;
        }
      }
      return true;
    });
  }, [feed.items, filter, mediaUpdates]);

  const days = useMemo(() => {
    const byDay = new Map<string, FeedBlock[]>();
    const push = (day: string, block: FeedBlock) => {
      const list = byDay.get(day);
      if (list) list.push(block);
      else byDay.set(day, [block]);
    };

    if (filter === "all" || filter === "photos") {
      for (const u of mediaUpdates) {
        push(dayKey(u.created), { kind: "media", key: `m-${u.id}`, created: u.created, update: u });
      }
    }

    if (filter !== "photos") {
      for (const g of groupBy(shown, (c) => dayKey(c.created))) {
        for (const burst of groupUserBursts(toRows(g.items))) {
          push(g.key, burst);
        }
      }
    }

    return [...byDay.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, blocks]) => ({
        key,
        blocks: blocks.sort((a, b) => ms(b.created) - ms(a.created)),
      }));
  }, [shown, mediaUpdates, filter]);

  // A rare filter would page through the whole log: after a few pages that
  // add nothing it waits for a click instead.
  const [misses, setMisses] = useState(0);
  const seen = useRef({ items: feed.items.length, shown: shown.length, filter });
  useEffect(() => {
    const prev = seen.current;
    seen.current = { items: feed.items.length, shown: shown.length, filter };
    if (prev.filter !== filter) setMisses(0);
    else if (feed.items.length > prev.items) setMisses((n) => (shown.length > prev.shown ? 0 : n + 1));
  }, [feed.items.length, shown.length, filter]);
  const paused = filter !== "all" && filter !== "photos" && misses >= MAX_MISSES;

  if (feed.items.length === 0 && mediaUpdates.length === 0) {
    return <p className="rounded-lg border border-dashed px-4 py-10 text-center text-muted-foreground">No updates yet.</p>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <FilterBar value={filter === "photos" ? "all" : filter} onChange={(f) => withViewTransition(() => setFilter(f))} />
        {mediaUpdates.length > 0 && (
          <button
            type="button"
            aria-pressed={filter === "photos"}
            onClick={() => withViewTransition(() => setFilter(filter === "photos" ? "all" : "photos"))}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
              filter === "photos" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ImageIcon className="size-3.5" aria-hidden />
            Photos
            <span className="text-xs text-muted-foreground tabular-nums">{mediaUpdates.length}</span>
          </button>
        )}
      </div>

      {days.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-muted-foreground">
          {filter === "photos" ? "No photo updates yet." : EMPTY_FILTER[filter]}
        </p>
      ) : (
        days.map((g) => (
          <section
            key={g.key || "undated"}
            aria-labelledby={`changes-${g.key}`}
            className="flex min-w-0 flex-col gap-3"
          >
            <GroupHeading id={`changes-${g.key}`} count={g.blocks.length} unit={["update", "updates"]}>
              {dayLabel(g.key)}
            </GroupHeading>
            <div className="flex min-w-0 flex-col gap-3">
              {g.blocks.map((block) => (
                <div key={block.key} className="min-w-0">
                  {block.kind === "media" ? (
                    <MediaUpdateCard
                      update={block.update}
                      deviceName={look.deviceName(block.update.device_slug) ?? block.update.device_slug}
                    />
                  ) : (
                    <BurstCard burst={block} look={look} />
                  )}
                </div>
              ))}
            </div>
          </section>
        ))
      )}
      {filter !== "photos" && (
        <FeedEnd
          feed={feed}
          total={total}
          paused={paused}
          onResume={() => {
            setMisses(0);
            void feed.more();
          }}
        />
      )}
    </div>
  );
}
