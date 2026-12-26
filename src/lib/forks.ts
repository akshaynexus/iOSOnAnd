// src/lib/forks.ts — fork field validation and the fork read shape, shared by
// /api/forks, /api/forks/:id, /api/forks/sync, /api/forks/:id/devices,
// /api/repos/* and the device views.
//
// `verified` is a trust statement: a maintainer may only file `fork-claim`;
// `reproduced` and `merged` are set by an admin. `kind` (upstream | fork |
// standalone) is admin-only too. The repo name is unique (migrations/0004).
//
// Read shape (ForkView): the forks row plus
//   maintainer  {id, display_name, github_login} | null  (the first maintainer)
//   maintainers [{id, display_name, github_login, since}]  (repo_maintainers)
//   supports    [{device_slug, device_name, is_main, support, via, note}]  (repo_devices)
//   based_on    [{base, base_repo_url, relation, note}]  (repo_lineage, migrations/0006)
//   base_project  the family label (forks.base_project)

import { chunkQueries, queryAll, queryBatch, queryFirst, queryInChunks, exec } from '@/lib/db';
import {
  FORK_KINDS,
  FORK_MODES,
  HttpError,
  SUPPORT_LEVELS,
  canEditDevice,
  VERIFIED,
  isAdmin,
  nowIso,
  oneOf,
  str,
  validHttpUrl,
  validRepo,
} from '@/lib/auth';
import type { UserRow } from '@/lib/auth';
import type { Fork } from '@/lib/types';

/** Text columns a fork write may carry, with their length caps. */
export const FORK_TEXT: Record<string, number> = {
  branch: 200,
  url: 500,
  best_result: 2000,
  ported: 4000,
  fork_only: 4000,
  notes: 4000,
};

/** OWNER/REPO from a repo, a github.com URL or an OWNER/REPO.git; null when it is none of these. */
export function normalizeRepo(raw: string): string | null {
  const repo = String(raw || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  return validRepo(repo) ? repo : null;
}

/** True when `url` is empty or points to `repo`'s default GitHub page. */
export function isDefaultGithubUrl(url: string, repo: string): boolean {
  const u = String(url || '').trim();
  if (!u) return true;
  return /^https?:\/\/(www\.)?github\.com\//i.test(u) && normalizeRepo(u)?.toLowerCase() === repo.toLowerCase();
}

export function forkRepo(body: Record<string, any>): string {
  const raw = str(body, 'repo', 200);
  if (!raw) throw new HttpError(400, 'repo required', 'send {"repo":"OWNER/NAME"} plus optional device_slug/branch/url');
  const repo = normalizeRepo(raw);
  if (!repo) throw new HttpError(400, 'bad repo', 'repo must look like OWNER/NAME (GitHub), e.g. "YMGPwcca/OneiOS"');
  return repo;
}

/** Validated text field (url must be http(s)). */
export function forkText(body: Record<string, any>, f: string): string {
  const v = str(body, f, FORK_TEXT[f]);
  if (f === 'url' && v && !validHttpUrl(v)) throw new HttpError(400, 'bad url', 'url must be an http(s):// URL');
  return v;
}

export function forkVerified(user: UserRow, raw: unknown): string {
  const v = oneOf(VERIFIED, String(raw), 'verified');
  if (v !== 'fork-claim' && !isAdmin(user)) {
    throw new HttpError(403, 'admin required', `only an admin marks a fork "${v}"; maintainers file "fork-claim"`);
  }
  return v;
}

export function forkKind(user: UserRow, raw: unknown): string {
  const v = oneOf(FORK_KINDS, String(raw), 'kind');
  if (v !== 'fork' && !isAdmin(user)) {
    throw new HttpError(403, 'admin required', `only an admin marks a repo "${v}"`);
  }
  return v;
}

export function forkMode(raw: unknown): string {
  return oneOf(FORK_MODES, String(raw ?? 'native'), 'mode');
}

/** device_slug from a body: undefined when absent, null when explicitly empty. */
export function forkDevice(body: Record<string, any>): string | null | undefined {
  if (body.device_slug === undefined && body.device === undefined) return undefined;
  const v = str(body, body.device_slug !== undefined ? 'device_slug' : 'device', 64);
  return v || null;
}

/* ------------------------------------------------------------------ */
/* Read shape                                                          */
/* ------------------------------------------------------------------ */

export interface UserRef {
  id: number;
  display_name: string;
  github_login: string | null;
}

export interface SupportRow {
  device_slug: string;
  device_name: string;
  is_main: boolean;
  support: string;
  via: string | null;
  note: string;
}

export interface BasedOn {
  base: string;
  base_repo_url: string | null;
  relation: string;
  category?: string;
  note: string;
}

export const LINEAGE_RELATIONS = ['fork-of', 'derived-from', 'ported-from', 'uses'] as const;
export const LINEAGE_CATEGORIES = ['kernel', 'boot', 'gpu', 'drivers', 'app', 'tools', 'reference'] as const;
export type LineageCategory = (typeof LINEAGE_CATEGORIES)[number];

export type ForkRow = Fork & {
  kind: string;
  mode?: string;
  base_project: string;
  maintainer_user_id: number | null;
  maintainer_since: string | null;
  m_display_name?: string | null;
  m_github_login?: string | null;
};

export type ForkView = Omit<ForkRow, 'm_display_name' | 'm_github_login' | 'mode'> & {
  mode: string;
  /** The first maintainer (older clients read this); `maintainers` has them all. */
  maintainer: UserRef | null;
  /** Everyone who maintains the repo (repo_maintainers), longest-standing first. */
  maintainers: Array<UserRef & { since: string }>;
  supports: SupportRow[];
  based_on: BasedOn[];
};

export const FORK_SELECT = `SELECT f.*, u.display_name AS m_display_name, u.github_login AS m_github_login
  FROM forks f LEFT JOIN users u ON u.id = f.maintainer_user_id`;

const SUPPORT_ORDER = `CASE rd.support WHEN 'primary' THEN 0 WHEN 'merged' THEN 1 WHEN 'ported' THEN 2 ELSE 3 END`;

/** True when the user is one of the repo's maintainers. */
export async function isRepoMaintainer(userId: number, forkId: number): Promise<boolean> {
  return !!(await queryFirst('SELECT 1 AS ok FROM repo_maintainers WHERE fork_id = ? AND user_id = ?', [forkId, userId]));
}

/** The repo's maintainers' user ids, longest-standing first. */
export async function repoMaintainerIds(forkId: number): Promise<number[]> {
  return (await queryAll<{ user_id: number }>('SELECT user_id FROM repo_maintainers WHERE fork_id = ? ORDER BY since, user_id', [forkId])).map((r) => r.user_id);
}

export const FORK_SUP_SQL = `SELECT rd.fork_id, rd.device_slug, COALESCE(d.name, rd.device_slug) AS device_name, rd.support, v.repo AS via, rd.note,
       CASE WHEN d.main_fork_id = rd.fork_id THEN 1 ELSE 0 END AS is_main
       FROM repo_devices rd LEFT JOIN devices d ON d.slug = rd.device_slug LEFT JOIN forks v ON v.id = rd.via_fork_id`;
export const FORK_SUP_ORDER = `ORDER BY ${SUPPORT_ORDER}, rd.device_slug`;
export const FORK_LIN_SQL = 'SELECT fork_id, base, relation, category, note, base_exists FROM repo_lineage';
export const FORK_LIN_ORDER = `ORDER BY CASE relation WHEN 'fork-of' THEN 0 WHEN 'derived-from' THEN 1 WHEN 'ported-from' THEN 2 ELSE 3 END, base`;
export const FORK_MNT_SQL = 'SELECT rm.fork_id, u.id, u.display_name, u.github_login, rm.since FROM repo_maintainers rm JOIN users u ON u.id = rm.user_id';
export const FORK_MNT_ORDER = 'ORDER BY rm.since, u.id';

export type ForkSupRow = Omit<SupportRow, 'is_main'> & { fork_id: number; is_main: number };
export type ForkLinRow = { fork_id: number; base: string; relation: string; category?: string; note: string; base_exists: number };
export type ForkMntRow = { fork_id: number; id: number; display_name: string | null; github_login: string | null; since: string };

export function assembleForkViews(rows: ForkRow[], sup: ForkSupRow[], lin: ForkLinRow[], mnt: ForkMntRow[]): ForkView[] {
  const byFork = new Map<number, SupportRow[]>();
  for (const { fork_id, is_main, ...s } of sup) {
    if (!byFork.has(fork_id)) byFork.set(fork_id, []);
    byFork.get(fork_id)!.push({ ...s, is_main: Boolean(is_main) });
  }
  const mntByFork = new Map<number, Array<UserRef & { since: string }>>();
  for (const { fork_id, id, display_name, github_login, since } of mnt) {
    if (!mntByFork.has(fork_id)) mntByFork.set(fork_id, []);
    mntByFork.get(fork_id)!.push({ id, display_name: display_name ?? '', github_login: github_login ?? null, since });
  }
  const linByFork = new Map<number, BasedOn[]>();
  for (const { fork_id, base, relation, category, note, base_exists } of lin) {
    if (!linByFork.has(fork_id)) linByFork.set(fork_id, []);
    const url = validRepo(base) && Number(base_exists) !== 0 ? `https://github.com/${base}` : null;
    linByFork.get(fork_id)!.push({ base, base_repo_url: url, relation, ...(category ? { category } : {}), note });
  }
  return rows.map(({ m_display_name, m_github_login, ...f }) => ({
    ...f,
    kind: f.kind || 'fork',
    mode: f.mode || 'native',
    maintainer:
      f.maintainer_user_id != null
        ? { id: f.maintainer_user_id, display_name: m_display_name ?? '', github_login: m_github_login ?? null }
        : null,
    maintainers: mntByFork.get(f.id) ?? [],
    base_project: f.base_project ?? '',
    supports: byFork.get(f.id) ?? [],
    based_on: linByFork.get(f.id) ?? [],
  }));
}

/** Attach maintainers, supports and lineage to fork rows in a single D1 batch round-trip. */
export async function forkViews(rows: ForkRow[], opts?: { all?: boolean }): Promise<ForkView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const supQ = opts?.all
    ? [{ sql: `${FORK_SUP_SQL} ${FORK_SUP_ORDER}` }]
    : chunkQueries(`${FORK_SUP_SQL} WHERE rd.fork_id`, FORK_SUP_ORDER, ids);
  const linQ = opts?.all
    ? [{ sql: `${FORK_LIN_SQL} ${FORK_LIN_ORDER}` }]
    : chunkQueries(`${FORK_LIN_SQL} WHERE fork_id`, FORK_LIN_ORDER, ids);
  const mntQ = opts?.all
    ? [{ sql: `${FORK_MNT_SQL} ${FORK_MNT_ORDER}` }]
    : chunkQueries(`${FORK_MNT_SQL} WHERE rm.fork_id`, FORK_MNT_ORDER, ids);

  const results = await queryBatch([...supQ, ...linQ, ...mntQ]);
  const sup = results.slice(0, supQ.length).flat() as ForkSupRow[];
  const lin = results.slice(supQ.length, supQ.length + linQ.length).flat() as ForkLinRow[];
  const mnt = results.slice(supQ.length + linQ.length).flat() as ForkMntRow[];
  return assembleForkViews(rows, sup, lin, mnt);
}

export async function forkView(row: ForkRow): Promise<ForkView> {
  return (await forkViews([row]))[0];
}

export async function loadForkRow(id: string | number): Promise<ForkRow> {
  if (!/^\d{1,15}$/.test(String(id))) throw new HttpError(404, 'unknown fork', 'fork ids are numeric');
  const row = await queryFirst<ForkRow>(`${FORK_SELECT} WHERE f.id = ?`, [Number(id)]);
  if (!row) throw new HttpError(404, 'unknown fork', 'GET /api/forks to list known forks');
  return row;
}

export async function findForkByRepo(repo: string): Promise<ForkRow | null> {
  return queryFirst<ForkRow>(`${FORK_SELECT} WHERE f.repo = ? COLLATE NOCASE`, [repo]);
}

/** Device-level view: every repo that supports a device, main repo first, then upstream/standalone/forks. */
export interface SupportedBy {
  fork_id: number;
  repo: string;
  kind: string;
  mode: string;
  base_project: string;
  support: string;
  via: string | null;
  note: string;
  is_main: boolean;
  status: string;
  best_result: string;
  maintainer_count: number;
  works: number;
  broken: number;
  in_progress: number;
  boots: number;
}

export const SUPPORTED_BY_SQL = `SELECT rd.device_slug, f.id AS fork_id, f.repo, f.kind, COALESCE(f.mode, 'native') AS mode, f.base_project,
            rd.support, v.repo AS via, rd.note,
            COALESCE(r.status, 'unknown') AS status,
            COALESCE(r.best_result, CASE WHEN f.device_slug = d.slug THEN f.best_result END, '') AS best_result,
            (SELECT COUNT(*) FROM repo_maintainers rm WHERE rm.fork_id = f.id) AS maintainer_count,
            COALESCE(c.works, 0) AS works, COALESCE(c.broken, 0) AS broken,
            COALESCE(c.in_progress, 0) AS in_progress, COALESCE(c.boots, 0) AS boots,
            CASE WHEN d.main_fork_id = f.id THEN 1 ELSE 0 END AS is_main
       FROM repo_devices rd
       JOIN forks f ON f.id = rd.fork_id
       JOIN devices d ON d.slug = rd.device_slug
       LEFT JOIN repo_results r ON r.device_slug = rd.device_slug AND r.fork_id = rd.fork_id
       LEFT JOIN (
         SELECT s.device_slug, s.fork_id, SUM(s.state = 'works') AS works, SUM(s.state = 'broken') AS broken,
                SUM(s.state = 'in-progress') AS in_progress, MAX(s.area_slug = 'boot' AND s.state = 'works') AS boots
           FROM device_status s JOIN areas a ON a.slug = s.area_slug JOIN devices dv ON dv.slug = s.device_slug
          WHERE s.os = 'ios' AND a.scope <> 'extra' AND (a.scope <> 'oneios' OR dv.base = 'oneios')
          GROUP BY s.device_slug, s.fork_id
       ) c ON c.device_slug = rd.device_slug AND c.fork_id = rd.fork_id
       LEFT JOIN forks v ON v.id = rd.via_fork_id`;
export const SUPPORTED_BY_ORDER = `ORDER BY is_main DESC, CASE f.kind WHEN 'upstream' THEN 0 WHEN 'standalone' THEN 1 ELSE 2 END, ${SUPPORT_ORDER}, f.repo`;
export type SupportedByRow = Omit<SupportedBy, 'is_main'> & { device_slug: string; is_main: number };

export function groupSupportedBy(rows: SupportedByRow[]): Map<string, SupportedBy[]> {
  const m = new Map<string, SupportedBy[]>();
  for (const { device_slug, is_main, ...r } of rows) {
    if (!m.has(device_slug)) m.set(device_slug, []);
    m.get(device_slug)!.push({ ...r, is_main: Boolean(is_main) });
  }
  return m;
}

export async function supportedBy(slugs: string[]): Promise<Map<string, SupportedBy[]>> {
  const rows = await queryInChunks<SupportedByRow>(`${SUPPORTED_BY_SQL} WHERE rd.device_slug`, SUPPORTED_BY_ORDER, slugs);
  return groupSupportedBy(rows);
}

/* ------------------------------------------------------------------ */
/* repo_devices writes                                                 */
/* ------------------------------------------------------------------ */

export function supportLevel(raw: unknown): string {
  return oneOf(SUPPORT_LEVELS, String(raw ?? ''), 'support');
}

/** Upsert one repo_devices row. */
export async function setSupport(
  forkId: number,
  deviceSlug: string,
  support: string,
  viaForkId: number | null,
  note: string,
): Promise<void> {
  await exec(
    `INSERT INTO repo_devices (fork_id, device_slug, support, via_fork_id, note, updated) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(fork_id, device_slug) DO UPDATE SET support = excluded.support, via_fork_id = excluded.via_fork_id,
       note = excluded.note, updated = excluded.updated`,
    [forkId, deviceSlug, support, viaForkId, note, nowIso()],
  );
}

/** Keep the selected repo visible even if an unlink races with a switch. */
export const SUPPORT_NOT_MAIN_SQL = `NOT EXISTS (
  SELECT 1 FROM devices WHERE slug = repo_devices.device_slug AND main_fork_id = repo_devices.fork_id
)`;

/**
 * Keep the fork's own device (forks.device_slug) in repo_devices: 'primary'
 * for an upstream or standalone repo, 'merged' for a merged fork, else
 * 'claimed'. An existing stronger row (primary, merged, ported) is kept when
 * the computed level is only 'claimed'. `previous`: the device the fork moved
 * away from; remove its 'claimed' or 'primary' row unless that phone still
 * uses this fork as its main repo.
 */
export async function syncOwnSupport(
  fork: { id: number; device_slug: string | null; kind?: string; verified?: string },
  previous?: string | null,
): Promise<void> {
  if (previous && previous !== fork.device_slug) {
    await exec(`DELETE FROM repo_devices WHERE fork_id = ? AND device_slug = ? AND support IN ('claimed', 'primary') AND ${SUPPORT_NOT_MAIN_SQL}`, [
      fork.id,
      previous,
    ]);
  }
  if (!fork.device_slug) return;
  const level =
    fork.kind === 'upstream' || fork.kind === 'standalone' ? 'primary' : fork.verified === 'merged' ? 'merged' : 'claimed';
  const cur = await queryFirst<{ support: string }>('SELECT support FROM repo_devices WHERE fork_id = ? AND device_slug = ?', [
    fork.id,
    fork.device_slug,
  ]);
  if (cur && (cur.support === level || level === 'claimed')) return;
  await exec(
    `INSERT INTO repo_devices (fork_id, device_slug, support, note, updated) VALUES (?, ?, ?, '', ?)
     ON CONFLICT(fork_id, device_slug) DO UPDATE SET support = excluded.support, updated = excluded.updated`,
    [fork.id, fork.device_slug, level, nowIso()],
  );
}

/** Admin, one of the repo's maintainers, or a maintainer of the fork's device. */
export async function canEditFork(user: UserRow, fork: ForkRow): Promise<boolean> {
  if (isAdmin(user)) return true;
  if (await isRepoMaintainer(user.id, fork.id)) return true;
  return canEditDevice(user, fork.device_slug);
}

/** Upsert one repo_lineage row for a tracked fork; base_fork_id is resolved when the base is a tracked repo. */
export async function setLineage(
  fork: { id: number; repo: string },
  base: string,
  relation: string,
  note: string,
  source: string,
  baseExists = true,
  category = '',
): Promise<void> {
  const baseFork = validRepo(base) ? await queryFirst<{ id: number }>('SELECT id FROM forks WHERE repo = ? COLLATE NOCASE', [base]) : null;
  // A base already known to 404 on GitHub (lineage_repos.repo_exists = 0) never gets a link,
  // whatever the caller passed; a tracked base always exists.
  if (!baseFork && baseExists && validRepo(base)) {
    const known = await queryFirst<{ repo_exists: number }>(
      'SELECT repo_exists FROM lineage_repos WHERE repo = ? COLLATE NOCASE',
      [base],
    );
    if (known && Number(known.repo_exists) === 0) baseExists = false;
  }
  await exec(
    `INSERT INTO repo_lineage (repo, fork_id, base, base_fork_id, relation, category, note, source, base_exists) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(repo, base, relation) DO UPDATE SET fork_id = excluded.fork_id, base_fork_id = excluded.base_fork_id,
       category = CASE WHEN excluded.category <> '' THEN excluded.category ELSE repo_lineage.category END,
       note = excluded.note, source = excluded.source, base_exists = excluded.base_exists`,
    [fork.repo, fork.id, base, baseFork?.id ?? null, relation, category, note, source, baseExists ? 1 : 0],
  );
}

/** A repo became tracked: attach the lineage rows that name it (as the repo or as a base). */
export async function linkLineage(fork: { id: number; repo: string }): Promise<void> {
  await exec('UPDATE repo_lineage SET fork_id = ?, repo = ? WHERE repo = ? COLLATE NOCASE', [fork.id, fork.repo, fork.repo]);
  await exec('UPDATE repo_lineage SET base_fork_id = ? WHERE base = ? COLLATE NOCASE', [fork.id, fork.repo]);
  await exec('DELETE FROM lineage_repos WHERE repo = ? COLLATE NOCASE', [fork.repo]);
}

const SUPPORT_RANK: Record<string, number> = { primary: 0, merged: 1, ported: 2, claimed: 3 };

/**
 * A device's family labels: the distinct base_project of the repos that
 * support it (supported_by first, then its own forks), ordered by the best
 * support level, then by how many repos carry the label, then by name.
 * 'unknown' (and '') count only when nothing else is known.
 */
export function deviceFamilies(
  supported: Array<{ base_project: string; support: string }>,
  forks: Array<{ base_project: string }>,
): string[] {
  const agg = new Map<string, { rank: number; n: number }>();
  const add = (fam: string, rank: number) => {
    const k = (fam || '').trim();
    const e = agg.get(k) ?? { rank: 9, n: 0 };
    e.rank = Math.min(e.rank, rank);
    e.n += 1;
    agg.set(k, e);
  };
  for (const s of supported) add(s.base_project, SUPPORT_RANK[s.support] ?? 3);
  for (const f of forks) add(f.base_project, 3);
  const order = (a: [string, { rank: number; n: number }], b: [string, { rank: number; n: number }]) =>
    a[1].rank - b[1].rank || b[1].n - a[1].n || a[0].localeCompare(b[0]);
  const known = [...agg.entries()].filter(([k]) => k && k !== 'unknown').sort(order).map(([k]) => k);
  if (known.length) return known;
  return agg.size ? ['unknown'] : [];
}
