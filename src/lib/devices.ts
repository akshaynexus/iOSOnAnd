// src/lib/devices.ts — device rows with their statuses, forks, claims and
// maintainers attached in a fixed number of queries (no per-device N+1).
// Used by GET /api/devices, GET /api/devices/:slug and GET /api/search, so the
// dashboard's matrix gets every cell from one list call.

import { gpuInfo, type GpuInfo } from '@/lib/gpu';
import {
  GPU_ACCEL_COLS,
  GPU_ISSUE_COLS,
  GPU_ISSUE_ORDER,
  mapGpuAccel,
  mapGpuIssue,
  type GpuAccel,
  type GpuAccelRow,
  type GpuIssue,
} from '@/lib/gpuAccel';
import { APPLE_SERVICES_COLS, mapAppleServices, type AppleServices, type AppleServicesRow } from '@/lib/appleServices';
import { PORTING_ORDER, summaryOf, type PortingRecordSummary, type PortingRow } from '@/lib/porting';
import { FEATURE_COLS, type DeviceFeature } from '@/lib/features';
import { D1_CHUNK, chunkQueries, queryBatch, type BatchQuery } from '@/lib/db';
import { BASES, HttpError, MAINTAINERS_SQL, oneOf, str } from '@/lib/auth';
import { PUBLIC_CHANGELOG_WHERE } from '@/lib/changelog';
import type { Area, ChangelogEntry, Claim, Device, DeviceStatus, RedditPost } from '@/lib/types';
import {
  FORK_LIN_ORDER,
  FORK_LIN_SQL,
  FORK_MNT_ORDER,
  FORK_MNT_SQL,
  FORK_SELECT,
  FORK_SUP_ORDER,
  FORK_SUP_SQL,
  SUPPORTED_BY_ORDER,
  SUPPORTED_BY_SQL,
  assembleForkViews,
  deviceFamilies,
  groupSupportedBy,
  type ForkLinRow,
  type ForkMntRow,
  type ForkRow,
  type ForkSupRow,
  type ForkView,
  type SupportedBy,
  type SupportedByRow,
} from '@/lib/forks';
import { MEDIA_SELECT, mapMedia, type Media, type MediaRow } from '@/lib/media';

export interface ClaimView {
  id: number;
  device_slug: string;
  user_id: number;
  user: string;
  note: string;
  status: string;
  updated: string;
}

export function claimLabel(
  displayName: string | null | undefined,
  githubLogin: string | null | undefined,
  userId: number,
): string {
  if (githubLogin) return `@${githubLogin}`;
  if (displayName) return displayName;
  return `user#${userId}`;
}

export type ClaimJoinRow = Claim & { display_name?: string | null; github_login?: string | null };

export function mapClaimRow(c: ClaimJoinRow): ClaimView {
  return {
    id: c.id,
    device_slug: c.device_slug,
    user_id: c.user_id,
    user: claimLabel(c.display_name, c.github_login, c.user_id),
    note: c.note,
    status: c.status,
    updated: c.updated,
  };
}

export const CLAIM_SELECT = `SELECT c.*, u.display_name, u.github_login FROM claims c LEFT JOIN users u ON u.id = c.user_id`;

export interface DeviceDetail extends Device {
  area_names: Record<string, string>;
  statuses: Array<DeviceStatus & { area_name: string }>;
  /** Other notable features: what the checklist does not list, or uncommon hardware that works (migration 0014). */
  features: DeviceFeature[];
  /** Status rows for other systems than iOS (macos, tvos), by system. */
  os_statuses: Record<string, Array<DeviceStatus & { area_name: string }>>;
  forks: ForkView[];
  claims: ClaimView[];
  maintainers: string[];
  /** The maintainers with their user ids (for links to /u/<id>). */
  maintainer_users: Array<{ id: number; label: string; github_login: string | null }>;
  posts: RedditPost[];
  /** Every repo that supports the device (repo_devices), main repo first. */
  supported_by: SupportedBy[];
  /** Selected main repo for this device (OWNER/REPO), or null. */
  main_repo: string | null;
  /** The newest image uploaded for the device. */
  latest_media: Media | null;
  media_count: number;
  /** The base_project labels of the repos that support it (src/lib/forks.ts deviceFamilies). */
  families: string[];
  /** families[0], or '' when the device has no repo. */
  family: string;
  /** The GPU and its family and open driver (src/lib/gpu.ts). */
  gpu: string;
  gpu_source: GpuInfo['gpu_source'];
  gpu_family: string;
  gpu_driver: string;
  gpu_accel: GpuAccel | null;
  gpu_issues: GpuIssue[];
  apple_services: AppleServices | null;
  porting: PortingRecordSummary[];
}

function mediaCountQueries(slugs: string[], all: boolean): BatchQuery[] {
  if (all) return [{ sql: 'SELECT device_slug, COUNT(*) AS n FROM media WHERE deleted = 0 GROUP BY device_slug' }];
  const out: BatchQuery[] = [];
  for (let i = 0; i < slugs.length; i += D1_CHUNK) {
    const part = slugs.slice(i, i + D1_CHUNK);
    out.push({
      sql: `SELECT device_slug, COUNT(*) AS n FROM media WHERE deleted = 0 AND device_slug IN (${part.map(() => '?').join(', ')}) GROUP BY device_slug`,
      params: part,
    });
  }
  return out;
}

function mediaLatestQueries(slugs: string[], all: boolean): BatchQuery[] {
  if (all) {
    return [
      {
        sql: `${MEDIA_SELECT} WHERE m.id IN (SELECT MAX(id) FROM media WHERE deleted = 0 AND content_type LIKE 'image/%' GROUP BY device_slug)`,
      },
    ];
  }
  const out: BatchQuery[] = [];
  for (let i = 0; i < slugs.length; i += D1_CHUNK) {
    const part = slugs.slice(i, i + D1_CHUNK);
    out.push({
      sql: `${MEDIA_SELECT} WHERE m.id IN (SELECT MAX(id) FROM media WHERE deleted = 0 AND content_type LIKE 'image/%' AND device_slug IN (${part.map(() => '?').join(', ')}) GROUP BY device_slug)`,
      params: part,
    });
  }
  return out;
}

/** Attach related rows to `devices` in 1 D1 batch round-trip (when `all`) or at most 2. Posts only when `withPosts`. */
export async function withDetails(devices: Device[], withPosts = false, opts?: { all?: boolean; forkId?: number | null }): Promise<DeviceDetail[]> {
  if (!devices.length) return [];
  const all = Boolean(opts?.all);
  const slugs = devices.map((d) => d.slug);

  const q: BatchQuery[] = [];
  const slice = (queries: BatchQuery[]): [number, number] => {
    const start = q.length;
    q.push(...queries);
    return [start, q.length];
  };
  const bySlugQ = (allSql: string, before: string, after: string): BatchQuery[] =>
    all ? [{ sql: allSql }] : chunkQueries(before, after, slugs);

  // Lists and the dashboard use the main views. A single report pins
  // every query to the selected fork, even if the main changes mid-read.
  const resultRows = (table: string, cols: string, order = '', join = '') => {
    const selected = opts?.forkId !== undefined;
    const from = `SELECT ${cols} FROM ${selected ? table : 'main_' + table} ds ${join}`;
    return selected
      ? [{ sql: `${from} WHERE ds.device_slug = ? AND ds.fork_id IS ? ${order}`, params: [slugs[0], opts.forkId] }]
      : bySlugQ(`${from} ${order}`, `${from} WHERE ds.device_slug`, order);
  };
  const rAreas = slice([{ sql: 'SELECT slug, name FROM areas' }]);
  const rStatuses = slice(resultRows('device_status', 'ds.*, a.name AS area_name', 'ORDER BY ds.area_slug', 'JOIN areas a ON a.slug = ds.area_slug'));
  const rForks = slice(
    bySlugQ(`${FORK_SELECT} WHERE f.device_slug IS NOT NULL ORDER BY f.repo`, `${FORK_SELECT} WHERE f.device_slug`, 'ORDER BY f.repo'),
  );
  const rClaims = slice(bySlugQ(`${CLAIM_SELECT} ORDER BY c.id DESC`, `${CLAIM_SELECT} WHERE c.device_slug`, 'ORDER BY c.id DESC'));
  const rPosts = slice(withPosts ? [{ sql: 'SELECT * FROM reddit_posts ORDER BY id DESC LIMIT 10' }] : []);
  const rSupport = slice(
    bySlugQ(`${SUPPORTED_BY_SQL} ${SUPPORTED_BY_ORDER}`, `${SUPPORTED_BY_SQL} WHERE rd.device_slug`, SUPPORTED_BY_ORDER),
  );
  const rMediaCounts = slice(mediaCountQueries(slugs, all));
  const rMediaLatest = slice(mediaLatestQueries(slugs, all));
  const rMaintainers = slice(
    bySlugQ(
      `SELECT DISTINCT m.device_slug, u.id AS user_id, u.display_name, u.github_login FROM (${MAINTAINERS_SQL}) m JOIN users u ON u.id = m.uid ORDER BY u.id`,
      `SELECT DISTINCT m.device_slug, u.id AS user_id, u.display_name, u.github_login FROM (${MAINTAINERS_SQL}) m JOIN users u ON u.id = m.uid WHERE m.device_slug`,
      'ORDER BY u.id',
    ),
  );
  const rFeatures = slice(resultRows('device_features', FEATURE_COLS, 'ORDER BY name COLLATE NOCASE'));
  const rAccel = slice(resultRows('gpu_accel', GPU_ACCEL_COLS));
  const rApple = slice(resultRows('apple_services', APPLE_SERVICES_COLS));
  const rPorting = slice(
    bySlugQ(
      `SELECT * FROM porting_records WHERE device_slug IS NOT NULL ${PORTING_ORDER}`,
      'SELECT * FROM porting_records WHERE device_slug',
      PORTING_ORDER,
    ),
  );
  const rIssues = slice(resultRows('gpu_issues', GPU_ISSUE_COLS, GPU_ISSUE_ORDER));

  // When loading all devices, also fetch fork relations and feature media in the same single batch round-trip.
  const rAllForkSup = slice(all ? [{ sql: `${FORK_SUP_SQL} ${FORK_SUP_ORDER}` }] : []);
  const rAllForkLin = slice(all ? [{ sql: `${FORK_LIN_SQL} ${FORK_LIN_ORDER}` }] : []);
  const rAllForkMnt = slice(all ? [{ sql: `${FORK_MNT_SQL} ${FORK_MNT_ORDER}` }] : []);
  const rAllFeatMedia = slice(all ? [{ sql: `${MEDIA_SELECT} WHERE m.deleted = 0 AND m.feature_id IS NOT NULL ORDER BY m.id` }] : []);

  const res = await queryBatch(q);
  const read = <T>([a, b]: [number, number]): T[] => res.slice(a, b).flat() as T[];

  const areas = read<{ slug: string; name: string }>(rAreas);
  const statuses = read<DeviceStatus & { area_name: string }>(rStatuses);
  const forkRows = read<ForkRow>(rForks);
  const claims = read<ClaimJoinRow>(rClaims);
  const posts = read<RedditPost>(rPosts);
  const support = groupSupportedBy(read<SupportedByRow>(rSupport));
  const mediaCounts = read<{ device_slug: string; n: number }>(rMediaCounts);
  const mediaLatest = read<MediaRow>(rMediaLatest);
  const maintainerRows = read<{ device_slug: string; user_id: number; display_name: string | null; github_login: string | null }>(rMaintainers);
  const featureRows = read<DeviceFeature>(rFeatures);
  const accelRows = read<GpuAccelRow>(rAccel);
  const appleRows = read<AppleServicesRow>(rApple);
  const portingRows = read<PortingRow>(rPorting);
  const issueRows = read<Omit<GpuIssue, 'kind_label'>>(rIssues);

  let forkSup: ForkSupRow[];
  let forkLin: ForkLinRow[];
  let forkMnt: ForkMntRow[];
  let featMediaRows: MediaRow[];

  if (all) {
    forkSup = read<ForkSupRow>(rAllForkSup);
    forkLin = read<ForkLinRow>(rAllForkLin);
    forkMnt = read<ForkMntRow>(rAllForkMnt);
    featMediaRows = read<MediaRow>(rAllFeatMedia);
  } else if (forkRows.length || featureRows.length) {
    const q2: BatchQuery[] = [];
    const slice2 = (queries: BatchQuery[]): [number, number] => {
      const start = q2.length;
      q2.push(...queries);
      return [start, q2.length];
    };
    const forkIds = forkRows.map((r) => r.id);
    const featIds = featureRows.map((r) => r.id);
    const s2Sup = slice2(forkIds.length ? chunkQueries(`${FORK_SUP_SQL} WHERE rd.fork_id`, FORK_SUP_ORDER, forkIds) : []);
    const s2Lin = slice2(forkIds.length ? chunkQueries(`${FORK_LIN_SQL} WHERE fork_id`, FORK_LIN_ORDER, forkIds) : []);
    const s2Mnt = slice2(forkIds.length ? chunkQueries(`${FORK_MNT_SQL} WHERE rm.fork_id`, FORK_MNT_ORDER, forkIds) : []);
    const s2Media = slice2(featIds.length ? chunkQueries(`${MEDIA_SELECT} WHERE m.deleted = 0 AND m.feature_id`, 'ORDER BY m.id', featIds) : []);
    const res2 = await queryBatch(q2);
    const read2 = <T>([a, b]: [number, number]): T[] => res2.slice(a, b).flat() as T[];
    forkSup = read2<ForkSupRow>(s2Sup);
    forkLin = read2<ForkLinRow>(s2Lin);
    forkMnt = read2<ForkMntRow>(s2Mnt);
    featMediaRows = read2<MediaRow>(s2Media);
  } else {
    forkSup = [];
    forkLin = [];
    forkMnt = [];
    featMediaRows = [];
  }

  const forks = assembleForkViews(forkRows, forkSup, forkLin, forkMnt);

  const media = new Map<string, { latest: Media | null; count: number }>();
  for (const c of mediaCounts) media.set(c.device_slug, { latest: null, count: Number(c.n) });
  for (const l of mediaLatest) {
    const e = media.get(l.device_slug) ?? { latest: null, count: 0 };
    e.latest = mapMedia(l);
    media.set(l.device_slug, e);
  }

  const featMedia = new Map<number, Media[]>();
  for (const m of featMediaRows) {
    const k = Number(m.feature_id);
    (featMedia.get(k) ?? featMedia.set(k, []).get(k)!).push(mapMedia(m));
  }
  const features = new Map<string, DeviceFeature[]>();
  for (const r of featureRows) {
    const item: DeviceFeature = { ...r, media: featMedia.get(r.id) ?? [] };
    (features.get(r.device_slug) ?? features.set(r.device_slug, []).get(r.device_slug)!).push(item);
  }

  const accel = new Map<string, GpuAccel>();
  for (const r of accelRows) accel.set(r.device_slug, mapGpuAccel(r));
  const apple = new Map<string, AppleServices>();
  for (const r of appleRows) apple.set(r.device_slug, mapAppleServices(r));

  const porting = new Map<string, PortingRecordSummary[]>();
  for (const r of portingRows) {
    if (!r.device_slug) continue;
    (porting.get(r.device_slug) ?? porting.set(r.device_slug, []).get(r.device_slug)!).push(summaryOf(r));
  }

  const issues = new Map<string, GpuIssue[]>();
  for (const r of issueRows) {
    (issues.get(r.device_slug) ?? issues.set(r.device_slug, []).get(r.device_slug)!).push(mapGpuIssue(r));
  }

  const area_names: Record<string, string> = {};
  for (const a of areas) area_names[a.slug] = a.name;
  const group = <T extends { device_slug: string | null }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = r.device_slug ?? '';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  };
  const st = group(statuses);
  const fk = group(forks);
  const cl = group(claims);
  const mt = group(maintainerRows);
  return devices.map((d) => {
    const dc = cl.get(d.slug) ?? [];
    const sup = support.get(d.slug) ?? [];
    const devForks = fk.get(d.slug) ?? [];
    const families = deviceFamilies(sup, devForks);
    const mainForkId = d.main_fork_id ?? null;
    const mainRepo =
      mainForkId != null
        ? (sup.find((s) => s.fork_id === mainForkId)?.repo ?? devForks.find((f) => f.id === mainForkId)?.repo ?? null)
        : (sup.find((s) => s.is_main)?.repo ?? null);
    // Approved claims and repo maintainers (src/lib/auth.ts, MAINTAINERS_SQL), one entry per user.
    const maintainers = [...new Set((mt.get(d.slug) ?? []).map((m) => claimLabel(m.display_name, m.github_login, m.user_id)))];
    // The same people with their ids, so pages can link to their profiles (/u/<id>).
    const maintainerUsers = [...new Map((mt.get(d.slug) ?? []).map((m) => [m.user_id, { id: m.user_id, label: claimLabel(m.display_name, m.github_login, m.user_id), github_login: m.github_login }])).values()];
    return {
      ...d,
      main_fork_id: mainForkId,
      main_repo: mainRepo,
      area_names,
      // statuses: the iOS (and iPadOS) checklist, as always; os_statuses: the other systems' rows, by system.
      features: features.get(d.slug) ?? [],
      statuses: (st.get(d.slug) ?? []).filter((s) => (s.os ?? 'ios') === 'ios'),
      os_statuses: (st.get(d.slug) ?? [])
        .filter((s) => (s.os ?? 'ios') !== 'ios')
        .reduce<Record<string, typeof statuses>>((m, s) => ((m[s.os] ??= []).push(s), m), {}),
      forks: devForks,
      claims: dc.map(mapClaimRow),
      maintainers,
      maintainer_users: maintainerUsers,
      posts: withPosts ? posts : [],
      supported_by: sup,
      families,
      family: families[0] ?? '',
      // The GPU (its own gpu field, else from the chip), its family and the open driver to read.
      ...gpuInfo(d),
      // How the acceleration works and how fast (migration 0018), or null.
      gpu_accel: accel.get(d.slug) ?? null,
      gpu_issues: issues.get(d.slug) ?? [],
      // How Apple services and Apple ID auth/verification work (migration 0030), or null.
      apple_services: apple.get(d.slug) ?? null,
      // Porting records of its repos from a porting framework (UniXNU), best-verified first.
      porting: porting.get(d.slug) ?? [],
      latest_media: media.get(d.slug)?.latest ?? null,
      media_count: media.get(d.slug)?.count ?? 0,
    };
  });
}

/** The v2 device fields (migrations/0004) and their caps; base and image_* are admin-only on PATCH. */
export const DEVICE_TEXT: Record<string, number> = {
  base: 16,
  gpu: 64,
  ios_version: 64,
  macos_version: 64,
  tvos_version: 64,
  image_url: 500,
  image_credit: 300,
  image_license: 100,
  image_source_url: 500,
};
export const DEVICE_ADMIN_FIELDS = ['base', 'image_url', 'image_credit', 'image_license', 'image_source_url'];

/** A validated v2 device field from a body (base is oneios | other; the URLs are https://). */
export function deviceField(body: Record<string, any>, k: string): string {
  const v = str(body, k, DEVICE_TEXT[k]);
  if (k === 'base') oneOf(BASES, v, 'base');
  if ((k === 'image_url' || k === 'image_source_url') && v && !/^https:\/\/[^\s]+$/.test(v)) {
    throw new HttpError(400, `bad ${k}`, `${k} must be an https:// URL (or empty)`);
  }
  return v;
}

export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Load the home dashboard in a single D1 batch round-trip.
 * Omits detail-only fields (claims, features, gpu_issues, area_names) and
 * leaves each device's `forks` empty because `forks` is returned at the top
 * level and re-attached on the client — cutting ~1.2 MB from SSR HTML.
 */
export async function loadDashboardData(feedPage = 50) {
  const [
    areasRaw,
    devicesRaw,
    statusesRaw,
    otherStatesRaw,
    forkRowsRaw,
    forkSupRaw,
    forkLinRaw,
    forkMntRaw,
    supportRaw,
    mediaCountsRaw,
    mediaLatestRaw,
    maintainersRaw,
    accelRaw,
    portingRaw,
    changelogRaw,
    changelogCountRaw,
    deviceUpdatesRaw,
    updateMediaRaw,
    standaloneMediaRaw,
  ] = await queryBatch([
    { sql: 'SELECT * FROM areas ORDER BY slug' },
    { sql: 'SELECT * FROM main_devices ORDER BY slug' },
    { sql: 'SELECT device_slug, area_slug, os, os_version, state, detail, source, updated FROM main_device_status ORDER BY area_slug' },
    // The project cards need only the area and state for secondary reports.
    { sql: `SELECT s.device_slug, s.fork_id, s.area_slug, s.state FROM device_status s
            JOIN devices d ON d.slug = s.device_slug
            WHERE s.os = 'ios' AND s.fork_id IS NOT NULL AND s.fork_id IS NOT d.main_fork_id AND s.state <> 'unknown'` },
    { sql: `${FORK_SELECT} ORDER BY CASE f.kind WHEN 'upstream' THEN 0 WHEN 'standalone' THEN 1 ELSE 2 END, f.repo COLLATE NOCASE` },
    { sql: `${FORK_SUP_SQL} ${FORK_SUP_ORDER}` },
    { sql: `${FORK_LIN_SQL} ${FORK_LIN_ORDER}` },
    { sql: `${FORK_MNT_SQL} ${FORK_MNT_ORDER}` },
    { sql: `${SUPPORTED_BY_SQL} ${SUPPORTED_BY_ORDER}` },
    { sql: 'SELECT device_slug, COUNT(*) AS n FROM media WHERE deleted = 0 GROUP BY device_slug' },
    { sql: `${MEDIA_SELECT} WHERE m.id IN (SELECT MAX(id) FROM media WHERE deleted = 0 AND content_type LIKE 'image/%' GROUP BY device_slug)` },
    { sql: `SELECT DISTINCT m.device_slug, u.id AS user_id, u.display_name, u.github_login FROM (${MAINTAINERS_SQL}) m JOIN users u ON u.id = m.uid ORDER BY u.id` },
    { sql: 'SELECT device_slug, method, fps_low, fps_high FROM main_gpu_accel' },
    { sql: 'SELECT device_slug, n_device, n_host, n_impl, n_planned FROM porting_records WHERE device_slug IS NOT NULL' },
    { sql: `SELECT * FROM changelog ${PUBLIC_CHANGELOG_WHERE} ORDER BY id DESC LIMIT ?`, params: [feedPage] },
    { sql: `SELECT COUNT(*) AS n FROM changelog ${PUBLIC_CHANGELOG_WHERE}` },
    {
      sql: `SELECT du.*, u.display_name, u.github_login FROM device_updates du
            LEFT JOIN users u ON u.id = du.user_id
            WHERE du.deleted = 0 AND EXISTS (SELECT 1 FROM media m WHERE m.update_id = du.id AND m.deleted = 0)
            ORDER BY du.id DESC LIMIT 25`,
    },
    {
      sql: `${MEDIA_SELECT} WHERE m.deleted = 0 AND m.update_id IN (
              SELECT du.id FROM device_updates du
              WHERE du.deleted = 0 AND EXISTS (SELECT 1 FROM media m2 WHERE m2.update_id = du.id AND m2.deleted = 0)
              ORDER BY du.id DESC LIMIT 25
            ) ORDER BY m.id`,
    },
    { sql: `${MEDIA_SELECT} WHERE m.deleted = 0 AND m.update_id IS NULL ORDER BY m.id DESC LIMIT 30` },
  ]);

  const areas = areasRaw as Area[];
  const devices = devicesRaw as Device[];
  const statuses = statusesRaw as DeviceStatus[];
  const forks = assembleForkViews(
    forkRowsRaw as ForkRow[],
    forkSupRaw as ForkSupRow[],
    forkLinRaw as ForkLinRow[],
    forkMntRaw as ForkMntRow[],
  );
  const support = groupSupportedBy(supportRaw as SupportedByRow[]);

  const media = new Map<string, { latest: Media | null; count: number }>();
  for (const c of mediaCountsRaw as Array<{ device_slug: string; n: number }>) {
    media.set(c.device_slug, { latest: null, count: Number(c.n) });
  }
  for (const l of mediaLatestRaw as MediaRow[]) {
    const e = media.get(l.device_slug) ?? { latest: null, count: 0 };
    e.latest = mapMedia(l);
    media.set(l.device_slug, e);
  }

  const group = <T extends { device_slug: string | null }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = r.device_slug ?? '';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  };
  const st = group(statuses);
  const fk = group(forks);
  const mt = group(maintainersRaw as Array<{ device_slug: string; user_id: number; display_name: string | null; github_login: string | null }>);

  const accel = new Map<string, { method: string; fps_low: number | null; fps_high: number | null }>();
  for (const r of accelRaw as Array<{ device_slug: string; method: string; fps_low: number | null; fps_high: number | null }>) {
    accel.set(r.device_slug, { method: r.method, fps_low: r.fps_low ?? null, fps_high: r.fps_high ?? null });
  }

  const porting = new Map<string, Array<{ counts: { device_verified: number; host_verified: number; implemented: number; planned: number } }>>();
  for (const r of portingRaw as Array<{ device_slug: string; n_device: number; n_host: number; n_impl: number; n_planned: number }>) {
    (porting.get(r.device_slug) ?? porting.set(r.device_slug, []).get(r.device_slug)!).push({
      counts: { device_verified: r.n_device, host_verified: r.n_host, implemented: r.n_impl, planned: r.n_planned },
    });
  }

  const otherStates = new Map<string, Record<string, string>>();
  for (const row of otherStatesRaw as Array<{ device_slug: string; fork_id: number; area_slug: string; state: string }>) {
    const key = `${row.device_slug}/${row.fork_id}`;
    const states = otherStates.get(key) ?? {};
    states[row.area_slug] = row.state;
    otherStates.set(key, states);
  }
  const dashboardDevices = devices.map((d) => {
    const sup = (support.get(d.slug) ?? []).map(link => {
      const states = otherStates.get(`${d.slug}/${link.fork_id}`);
      return states ? { ...link, states } : link;
    });
    const devForks = fk.get(d.slug) ?? [];
    const families = deviceFamilies(sup, devForks);
    const mainForkId = d.main_fork_id ?? null;
    const mainRepo =
      mainForkId != null
        ? (sup.find((s) => s.fork_id === mainForkId)?.repo ?? devForks.find((f) => f.id === mainForkId)?.repo ?? null)
        : (sup.find((s) => s.is_main)?.repo ?? null);
    const maintainers = [...new Set((mt.get(d.slug) ?? []).map((m) => claimLabel(m.display_name, m.github_login, m.user_id)))];
    const maintainerUsers = [
      ...new Map(
        (mt.get(d.slug) ?? []).map((m) => [
          m.user_id,
          { id: m.user_id, label: claimLabel(m.display_name, m.github_login, m.user_id), github_login: m.github_login },
        ]),
      ).values(),
    ];
    const devStatuses = st.get(d.slug) ?? [];
    const ga = accel.get(d.slug) ?? null;
    return {
      ...d,
      main_fork_id: mainForkId,
      main_repo: mainRepo,
      statuses: devStatuses.filter((s) => (s.os ?? 'ios') === 'ios'),
      os_statuses: devStatuses
        .filter((s) => (s.os ?? 'ios') !== 'ios')
        .reduce<Record<string, DeviceStatus[]>>((m, s) => ((m[s.os] ??= []).push(s), m), {}),
      // Reconstructed on the client from the top-level `forks` array.
      forks: [],
      claims: [],
      maintainers,
      maintainer_users: maintainerUsers,
      supported_by: sup,
      families,
      family: families[0] ?? '',
      ...gpuInfo(d),
      gpu_accel: ga,
      porting: porting.get(d.slug) ?? [],
      latest_media: media.get(d.slug)?.latest ?? null,
      media_count: media.get(d.slug)?.count ?? 0,
    };
  });

  const changelog = changelogRaw as ChangelogEntry[];
  const changelogTotal = Number((changelogCountRaw as Array<{ n: number }>)[0]?.n ?? changelog.length);

  const mediaByUpdate = new Map<number, Media[]>();
  for (const r of updateMediaRaw as Array<MediaRow & { update_id: number }>) {
    const k = Number(r.update_id);
    (mediaByUpdate.get(k) ?? mediaByUpdate.set(k, []).get(k)!).push(mapMedia(r));
  }
  const linkedUpdates = (
    deviceUpdatesRaw as Array<{
      id: number;
      device_slug: string;
      user_id: number;
      body: string;
      created: string;
      display_name?: string | null;
      github_login?: string | null;
    }>
  ).map((u) => ({
    id: u.id,
    device_slug: u.device_slug,
    body: u.body,
    user: { id: u.user_id, display_name: u.display_name ?? '', github_login: u.github_login ?? null },
    created: u.created,
    media: mediaByUpdate.get(u.id) ?? [],
  }));

  // Group standalone media uploads (uploaded directly without a device_updates row)
  // from the same user on the same device within 6 hours into Reddit-style media posts.
  const standaloneGroups: typeof linkedUpdates = [];
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
  for (const r of standaloneMediaRaw as MediaRow[]) {
    const item = mapMedia(r);
    const uid = r.user_id ?? 0;
    const t = Date.parse(r.created) || 0;
    const prev = standaloneGroups.find(
      (g) =>
        g.device_slug === r.device_slug &&
        g.user.id === uid &&
        Math.abs((Date.parse(g.created) || 0) - t) <= SIX_HOURS_MS,
    );
    if (prev) {
      prev.media.push(item);
      if (!prev.body && item.caption) prev.body = item.caption;
    } else {
      standaloneGroups.push({
        id: -r.id,
        device_slug: r.device_slug,
        body: item.caption || (item.area_slug ? `${item.area_slug} proof` : ''),
        user: { id: uid, display_name: r.display_name ?? '', github_login: r.github_login ?? null },
        created: r.created,
        media: [item],
      });
    }
  }

  const deviceUpdates = [...linkedUpdates, ...standaloneGroups]
    .filter((u) => u.media.length > 0)
    .sort((a, b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0))
    .slice(0, 30);

  return {
    areas,
    devices: dashboardDevices,
    forks,
    posts: [] as RedditPost[],
    postsTotal: 0,
    postsNext: null,
    changelog,
    changelogTotal,
    changelogNext: changelog.length < changelogTotal ? changelog.length : null,
    deviceUpdates,
  };
}
