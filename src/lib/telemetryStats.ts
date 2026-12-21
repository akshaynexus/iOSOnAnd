// src/lib/telemetryStats.ts — the aggregates behind /reports (GET /api/telemetry/stats): installs, sessions, FPS, thermal peaks and faults
// per phone, runtime and app version adoption, sessions and reports per day,
// and the OneiOS release download counts from GitHub (cached in D1, table
// github_cache, migration 0026). Every number is computed in D1 (GROUP BY,
// json_extract, json_each); no telemetry or report row is shipped to the
// Worker. Public output contains aggregates only: never a device_fp, an
// ip_hash, a key, a bundle key, settings, failed lines or samples. Admins also
// get the most common failed parts (metrics.failed[].part).

import { exec, queryBatch, queryFirst, type BatchQuery } from '@/lib/db';
import { env } from '@/lib/auth';
import { REPORTS_REPO } from '@/lib/reports';
import { parseCachedReleases, summarizeReleases, type ReleaseDownloads } from '@/lib/releaseCounts';
import { THERMAL_PEAKS_SQL, thermalPeaks, type ThermalPeaks } from '@/lib/thermalPeaks';
import { phoneReportLabel, modelLabel, runtimeEngine } from '@/lib/reportLabels';
import { resolveCatalogNames } from '@/lib/modelLookup';
import { FPS_MAX_SQL, GROUP_STATS_SQL, groupFilter, PHONE_KEY, RUNTIME_VERSION, type PhoneRuntimeGroup, type GroupOptions } from '@/lib/reportGroups';
import { RUNTIME_ENGINE_SQL } from '@/lib/telemetry';

export type { ReleaseDownloads };

export const STATS_DAYS = [7, 30, 90] as const;
export type StatsDays = (typeof STATS_DAYS)[number];

export interface PhoneStats {
  /** Stable filter key for the phone family. */
  key: string;
  device_slug: string | null;
  device_model: string;
  /** Display name, with the model as fallback. */
  label: string;
  installs: number;
  sessions: number;
  reports: number;
  reports_open: number;
  reports_fixed: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
  thermal_peaks: ThermalPeaks;
  panics: number;
  kernel_faults: number;
  host_faults: number;
  jetsam: number;
  crashes: number;
  duration_s: number;
  last_at: string;
}

export interface RuntimeStats {
  runtime_version: string;
  /** Distinct devices that sent a session or a report on this version. */
  devices: number;
  sessions: number;
  reports: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
  thermal_peaks: ThermalPeaks;
  faults: number;
  last_at: string;
}

interface EngineStats {
  runtime_engine: ReturnType<typeof runtimeEngine>;
  sessions: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
}

export interface AppStats {
  app_version: string;
  devices: number;
  sessions: number;
  reports: number;
  last_at: string;
}

export interface DayStats {
  day: string;
  sessions: number;
  /** Devices seen for the first time that day (first session or report). */
  new_installs: number;
  reports_open: number;
  reports_fixed: number;
  reports_closed: number;
  reports_pending: number;
}

export interface Downloads {
  repo: string;
  releases: ReleaseDownloads[];
  total: number;
  apk: number;
  runtime: number;
  tool: number;
  /** When the counts were fetched from GitHub ('' when never). */
  fetched_at: string;
  /** Set when the counts are missing or stale (GitHub unreachable). */
  note?: string;
}

export interface FailedPart {
  part: string;
  count: number;
  devices: number;
  /** Phone group keys (as in phones[].key) the part failed on. */
  phones: string[];
}

export interface TelemetryStats {
  days: StatsDays;
  since: string;
  device: string | null;
  runtime: string | null;
  groups: PhoneRuntimeGroup[];
  options: GroupOptions;
  totals: {
    installs: number;
    sessions: number;
    phones: number;
    fps_avg: number | null;
    fps_max: number | null;
    faults: number;
    reports: number;
    reports_open: number;
    reports_fixed: number;
    reports_closed: number;
    reports_pending: number;
    downloads: number;
  };
  phones: PhoneStats[];
  engines: EngineStats[];
  runtimes: RuntimeStats[];
  apps: AppStats[];
  daily: DayStats[];
  downloads: Downloads;
  /** Admin only. */
  top_failed?: FailedPart[];
}

const n = (v: unknown): number => (v == null ? 0 : Number(v) || 0);
function r1(v: unknown): number | null {
  if (v == null) return null;
  const x = Number(v);
  return Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
}

/** The union of everything that identifies an install: telemetry rows and attested reports. */
function eventsSql(filter: string): string {
  return `SELECT * FROM (
      SELECT ${PHONE_KEY} AS k, device_fp, app_version, ${RUNTIME_VERSION} AS release_key, created_at, 1 AS is_session FROM telemetry
      UNION ALL
      SELECT ${PHONE_KEY} AS k, device_fp, app_version, ${RUNTIME_VERSION} AS release_key, created_at, 0 AS is_session FROM reports WHERE device_fp != ''
    ) ${filter}`;
}

const FAULTS_SUM = `SUM(COALESCE(json_extract(metrics, '$.faults.panics'), 0) + COALESCE(json_extract(metrics, '$.faults.kernel_faults'), 0)
  + COALESCE(json_extract(metrics, '$.faults.host_faults'), 0) + COALESCE(json_extract(metrics, '$.faults.jetsam'), 0)
  + COALESCE(json_extract(metrics, '$.faults.crashes'), 0))`;

/** The days of the range, oldest first, as YYYY-MM-DD (UTC). */
function dayList(days: number, now = Date.now()): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(new Date(now - i * 86400_000).toISOString().slice(0, 10));
  return out;
}

export async function telemetryStats(opts: { days: StatsDays; device: string | null; runtime: string | null; admin: boolean }): Promise<TelemetryStats> {
  const { days, device, runtime: selectedRelease, admin } = opts;
  const range = dayList(days);
  const since = `${range[0]}T00:00:00.000Z`;
  const { where: fk, and: fkAnd, values: dv } = groupFilter(device, selectedRelease, true);
  const tel = `(SELECT *, ${PHONE_KEY} AS k, ${RUNTIME_VERSION} AS release_key FROM telemetry)`;
  const rep = `(SELECT *, ${PHONE_KEY} AS k, ${RUNTIME_VERSION} AS release_key FROM reports)`;

  const batchQueries: BatchQuery[] = [
    {
      sql: `SELECT k, MAX(device_slug) AS device_slug, MAX(device_model) AS device_model, COUNT(*) AS sessions,
                AVG(json_extract(metrics, '$.fps.avg')) AS fps_avg, MIN(json_extract(metrics, '$.fps.min')) AS fps_min, ${FPS_MAX_SQL},
                ${THERMAL_PEAKS_SQL},
                SUM(COALESCE(json_extract(metrics, '$.faults.panics'), 0)) AS panics,
                SUM(COALESCE(json_extract(metrics, '$.faults.kernel_faults'), 0)) AS kernel_faults,
                SUM(COALESCE(json_extract(metrics, '$.faults.host_faults'), 0)) AS host_faults,
                SUM(COALESCE(json_extract(metrics, '$.faults.jetsam'), 0)) AS jetsam,
                SUM(COALESCE(json_extract(metrics, '$.faults.crashes'), 0)) AS crashes,
                SUM(COALESCE(json_extract(metrics, '$.duration_s'), 0)) AS duration_s, MAX(created_at) AS last_at
           FROM ${tel} ${fk} GROUP BY k`,
      params: dv,
    },
    {
      sql: `SELECT k, MAX(device_slug) AS device_slug, MAX(device_model) AS device_model, COUNT(*) AS reports,
                SUM(issue_state = 'open') AS open, SUM(issue_state = 'completed') AS fixed, MAX(created_at) AS last_at
           FROM ${rep} ${fk} GROUP BY k`,
      params: dv,
    },
    { sql: `SELECT k, COUNT(DISTINCT device_fp) AS installs FROM (${eventsSql(fk)}) GROUP BY k`, params: dv },
    {
      sql: `SELECT ${RUNTIME_ENGINE_SQL} AS runtime_engine, COUNT(*) AS sessions,
                AVG(json_extract(metrics, '$.fps.avg')) AS fps_avg,
                MIN(json_extract(metrics, '$.fps.min')) AS fps_min, ${FPS_MAX_SQL}
           FROM ${tel} ${fk} GROUP BY runtime_engine ORDER BY fps_avg DESC, runtime_engine`,
      params: dv,
    },
    {
      sql: `SELECT release_key AS release_version, COUNT(*) AS sessions, AVG(json_extract(metrics, '$.fps.avg')) AS fps_avg,
                MIN(json_extract(metrics, '$.fps.min')) AS fps_min, ${FPS_MAX_SQL}, ${THERMAL_PEAKS_SQL}, ${FAULTS_SUM} AS faults, MAX(created_at) AS last_at
           FROM ${tel} ${fk} GROUP BY release_version`,
      params: dv,
    },
    {
      sql: `SELECT release_key AS runtime_version, COUNT(DISTINCT device_fp) AS devices, MAX(created_at) AS last_at FROM (${eventsSql(fk)}) GROUP BY release_key`,
      params: dv,
    },
    { sql: `SELECT release_key AS release_version, COUNT(*) AS reports FROM ${rep} ${fk} GROUP BY release_version`, params: dv },
    {
      sql: `SELECT app_version, COUNT(DISTINCT device_fp) AS devices, SUM(is_session) AS sessions, MAX(created_at) AS last_at
           FROM (${eventsSql(fk)}) GROUP BY app_version`,
      params: dv,
    },
    {
      sql: `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS sessions FROM ${tel} WHERE created_at >= ? ${fkAnd} GROUP BY day`,
      params: [since, ...dv],
    },
    {
      sql: `SELECT day, COUNT(*) AS n FROM (SELECT substr(MIN(created_at), 1, 10) AS day FROM (${eventsSql(fk)}) GROUP BY device_fp)
          WHERE day >= ? GROUP BY day`,
      params: [...dv, range[0]],
    },
    {
      sql: `SELECT substr(created_at, 1, 10) AS day, issue_state, COUNT(*) AS n FROM ${rep} WHERE created_at >= ? ${fkAnd} GROUP BY day, issue_state`,
      params: [since, ...dv],
    },
    {
      sql: `SELECT COUNT(*) AS sessions, COUNT(DISTINCT k) AS phones, AVG(json_extract(metrics, '$.fps.avg')) AS fps_avg, ${FPS_MAX_SQL}, ${FAULTS_SUM} AS faults
           FROM ${tel} ${fk}`,
      params: dv,
    },
    { sql: `SELECT COUNT(DISTINCT device_fp) AS installs, COUNT(DISTINCT k) AS phones FROM (${eventsSql(fk)})`, params: dv },
    { sql: `SELECT issue_state, COUNT(*) AS n FROM ${rep} ${fk} GROUP BY issue_state`, params: dv },
    {
      sql: `SELECT slug, name FROM devices WHERE slug IN (SELECT DISTINCT device_slug FROM telemetry WHERE device_slug IS NOT NULL
           UNION SELECT DISTINCT device_slug FROM reports WHERE device_slug IS NOT NULL)`,
    },
    { sql: GROUP_STATS_SQL },
  ];
  if (admin) {
    batchQueries.push({
      sql: `SELECT part, COUNT(*) AS count, COUNT(DISTINCT device_fp) AS devices, GROUP_CONCAT(DISTINCT k) AS phones FROM (
                SELECT CAST(json_extract(f.value, '$.part') AS TEXT) AS part, t.device_fp, t.k, t.release_key FROM ${tel} t, json_each(t.metrics, '$.failed') f
                UNION ALL
                SELECT CAST(json_extract(f.value, '$.part') AS TEXT) AS part, r.device_fp, r.k, r.release_key FROM ${rep} r, json_each(r.metrics, '$.failed') f
              ) WHERE part IS NOT NULL AND part != '' ${fkAnd} GROUP BY part ORDER BY count DESC, part LIMIT 25`,
      params: dv,
    });
  }

  const [batchRes, downloads] = await Promise.all([queryBatch(batchQueries), releaseDownloads()]);
  const phoneTel = batchRes[0] as Record<string, unknown>[];
  const phoneRep = batchRes[1] as Record<string, unknown>[];
  const phoneInst = batchRes[2] as Array<{ k: string; installs: number }>;
  const engineTel = batchRes[3] as Array<{ runtime_engine: string | null; sessions: number; fps_avg: number | null; fps_min: number | null; fps_max: number | null }>;
  const runtimeTel = batchRes[4] as Record<string, unknown>[];
  const runtimeEv = batchRes[5] as Record<string, unknown>[];
  const runtimeRep = batchRes[6] as Record<string, unknown>[];
  const appEv = batchRes[7] as Record<string, unknown>[];
  const dailyTel = batchRes[8] as Array<{ day: string; sessions: number }>;
  const dailyInst = batchRes[9] as Array<{ day: string; n: number }>;
  const dailyRep = batchRes[10] as Array<{ day: string; issue_state: string; n: number }>;
  const tot = (batchRes[11] as Record<string, unknown>[])[0] ?? null;
  const inst = (batchRes[12] as Array<{ installs: number; phones: number }>)[0] ?? null;
  const repStates = batchRes[13] as Array<{ issue_state: string; n: number }>;
  const names = batchRes[14] as Array<{ slug: string; name: string }>;
  const pairs = batchRes[15] as Array<Omit<PhoneRuntimeGroup, 'label'> & { slug: string | null; model: string }>;
  const failed = admin ? (batchRes[16] as Array<{ part: string; count: number; devices: number; phones: string }>) : null;

  const nameOf = new Map(names.map((d) => [d.slug, d.name]));
  const unresolvedModels: string[] = [];
  for (const r of [...phoneTel, ...phoneRep]) {
    const slug = typeof r.device_slug === 'string' && r.device_slug ? r.device_slug : null;
    if ((!slug || !nameOf.has(slug)) && typeof r.device_model === 'string' && r.device_model) {
      unresolvedModels.push(r.device_model);
    }
  }
  for (const pair of pairs) {
    if ((!pair.slug || !nameOf.has(pair.slug)) && !nameOf.has(pair.device_key) && pair.model) {
      unresolvedModels.push(pair.model);
    }
  }
  const catalogNames = await resolveCatalogNames(unresolvedModels);
  const resolvedName = (slug: string | null, key: string | null, model: string): string | null =>
    (slug && nameOf.get(slug)) || (key && nameOf.get(key)) || catalogNames.get(modelLabel(model)) || null;

  const phones = new Map<string, PhoneStats>();
  const phone = (k: string, slug: unknown, model: unknown): PhoneStats => {
    let p = phones.get(k);
    if (!p) {
      const s = typeof slug === 'string' && slug ? slug : null;
      const m = typeof model === 'string' ? model : '';
      p = {
        key: k,
        device_slug: s,
        device_model: m,
        label: phoneReportLabel({ device_name: resolvedName(s, k, m), device_slug: s, device_model: m }),
        installs: 0,
        sessions: 0,
        reports: 0,
        reports_open: 0,
        reports_fixed: 0,
        fps_avg: null,
        fps_min: null,
        fps_max: null,
        thermal_peaks: thermalPeaks(),
        panics: 0,
        kernel_faults: 0,
        host_faults: 0,
        jetsam: 0,
        crashes: 0,
        duration_s: 0,
        last_at: '',
      };
      phones.set(k, p);
    } else if (!p.device_slug && typeof slug === 'string' && slug) {
      p.device_slug = slug;
      p.label = nameOf.get(slug) || p.label;
    }
    if (!p.device_model && typeof model === 'string') p.device_model = model;
    return p;
  };
  for (const r of phoneTel) {
    const p = phone(String(r.k), r.device_slug, r.device_model);
    p.sessions = n(r.sessions);
    p.fps_avg = r1(r.fps_avg);
    p.fps_min = r1(r.fps_min);
    p.fps_max = r1(r.fps_max);
    p.thermal_peaks = thermalPeaks(r);
    p.panics = n(r.panics);
    p.kernel_faults = n(r.kernel_faults);
    p.host_faults = n(r.host_faults);
    p.jetsam = n(r.jetsam);
    p.crashes = n(r.crashes);
    p.duration_s = n(r.duration_s);
    p.last_at = String(r.last_at ?? '');
  }
  for (const r of phoneRep) {
    const p = phone(String(r.k), r.device_slug, r.device_model);
    p.reports = n(r.reports);
    p.reports_open = n(r.open);
    p.reports_fixed = n(r.fixed);
    if (String(r.last_at ?? '') > p.last_at) p.last_at = String(r.last_at);
  }
  for (const r of phoneInst) {
    const p = phones.get(String(r.k));
    if (p) p.installs = n(r.installs);
  }

  const runtimes = new Map<string, RuntimeStats>();
  const runtime = (v: unknown): RuntimeStats => {
    const key = String(v ?? '');
    let r = runtimes.get(key);
    if (!r) {
      r = { runtime_version: key, devices: 0, sessions: 0, reports: 0, fps_avg: null, fps_min: null, fps_max: null, thermal_peaks: thermalPeaks(), faults: 0, last_at: '' };
      runtimes.set(key, r);
    }
    return r;
  };
  for (const r of runtimeEv) {
    const x = runtime(r.runtime_version);
    x.devices = n(r.devices);
    x.last_at = String(r.last_at ?? '');
  }
  for (const r of runtimeTel) {
    const x = runtime(r.release_version);
    x.sessions = n(r.sessions);
    x.fps_avg = r1(r.fps_avg);
    x.fps_min = r1(r.fps_min);
    x.fps_max = r1(r.fps_max);
    x.thermal_peaks = thermalPeaks(r);
    x.faults = n(r.faults);
    if (String(r.last_at ?? '') > x.last_at) x.last_at = String(r.last_at);
  }
  for (const r of runtimeRep) runtime(r.release_version).reports = n(r.reports);

  const apps: AppStats[] = appEv
    .map((r) => ({ app_version: String(r.app_version ?? ''), devices: n(r.devices), sessions: n(r.sessions), reports: 0, last_at: String(r.last_at ?? '') }))
    .sort((a, b) => b.last_at.localeCompare(a.last_at));

  const byDay = new Map<string, DayStats>(
    range.map((day) => [day, { day, sessions: 0, new_installs: 0, reports_open: 0, reports_fixed: 0, reports_closed: 0, reports_pending: 0 }]),
  );
  for (const r of dailyTel) {
    const d = byDay.get(r.day);
    if (d) d.sessions = n(r.sessions);
  }
  for (const r of dailyInst) {
    const d = byDay.get(r.day);
    if (d) d.new_installs = n(r.n);
  }
  for (const r of dailyRep) {
    const d = byDay.get(r.day);
    if (!d) continue;
    if (r.issue_state === 'open') d.reports_open += n(r.n);
    else if (r.issue_state === 'completed') d.reports_fixed += n(r.n);
    else if (r.issue_state === 'closed') d.reports_closed += n(r.n);
    else d.reports_pending += n(r.n);
  }

  const state = (s: string) => n(repStates.find((x) => x.issue_state === s)?.n);
  const reportsTotal = repStates.reduce((s, x) => s + n(x.n), 0);
  // Keep both pickers usable after a filter narrows the results to one pair.
  const choices = new Map<string, string>();
  const releases = new Set<string>();
  const groups: PhoneRuntimeGroup[] = [];
  for (const { slug, model, ...pair } of pairs) {
    const label = phoneReportLabel({ device_slug: slug, device_name: resolvedName(slug, pair.device_key, model), device_model: model });
    choices.set(pair.device_key, label);
    releases.add(pair.runtime_version);
    if (device && pair.device_key !== device) continue;
    if (selectedRelease !== null && pair.runtime_version !== selectedRelease) continue;
    groups.push({ ...pair, label, fps_avg: r1(pair.fps_avg), fps_min: r1(pair.fps_min), fps_max: r1(pair.fps_max) });
  }
  const out: TelemetryStats = {
    days,
    since,
    device,
    runtime: selectedRelease,
    groups,
    options: {
      phones: Array.from(choices, ([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label)),
      runtimes: [...releases].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })),
    },
    totals: {
      installs: n(inst?.installs),
      sessions: n(tot?.sessions),
      phones: phones.size,
      fps_avg: r1(tot?.fps_avg),
      fps_max: r1(tot?.fps_max),
      faults: n(tot?.faults),
      reports: reportsTotal,
      reports_open: state('open'),
      reports_fixed: state('completed'),
      reports_closed: state('closed'),
      reports_pending: reportsTotal - state('open') - state('completed') - state('closed'),
      downloads: downloads.total,
    },
    phones: [...phones.values()].sort((a, b) => b.installs - a.installs || b.sessions - a.sessions || b.reports - a.reports || a.label.localeCompare(b.label)),
    engines: engineTel.map((r) => ({
      runtime_engine: runtimeEngine(r.runtime_engine),
      sessions: n(r.sessions),
      fps_avg: r1(r.fps_avg),
      fps_min: r1(r.fps_min),
      fps_max: r1(r.fps_max),
    })),
    runtimes: [...runtimes.values()].sort((a, b) => b.last_at.localeCompare(a.last_at)),
    apps,
    daily: [...byDay.values()],
    downloads,
  };
  if (failed) {
    out.top_failed = failed.map((f) => ({
      part: String(f.part),
      count: n(f.count),
      devices: n(f.devices),
      phones: String(f.phones ?? '')
        .split(',')
        .filter(Boolean),
    }));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Release downloads (GitHub, cached in D1 table github_cache)         */
/* ------------------------------------------------------------------ */

export const DOWNLOADS_TTL_MS = 60 * 60 * 1000;
/** After a failed fetch, ask GitHub again after this long (stale data is served meanwhile). */
export const DOWNLOADS_RETRY_MS = 10 * 60 * 1000;
const DOWNLOADS_KEY = `releases:${REPORTS_REPO}`;
const GITHUB_TIMEOUT_MS = 4000;

function downloadsOf(releases: ReleaseDownloads[], fetched_at: string, note?: string): Downloads {
  const sum = (k: 'apk' | 'runtime' | 'tool' | 'total') => releases.reduce((s, r) => s + r[k], 0);
  return {
    repo: REPORTS_REPO,
    releases,
    total: sum('total'),
    apk: sum('apk'),
    runtime: sum('runtime'),
    tool: sum('tool'),
    fetched_at,
    ...(note ? { note } : {}),
  };
}

async function fetchReleases(): Promise<ReleaseDownloads[]> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'iOSOnAnd-tracker/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = env('GITHUB_REPORTS_TOKEN');
  if (token) headers.Authorization = `Bearer ${token}`;
  const all: unknown[] = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetch(`https://api.github.com/repos/${REPORTS_REPO}/releases?per_page=100&page=${page}`, {
      headers,
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const list: unknown = await res.json();
    if (!Array.isArray(list)) throw new Error('GitHub sent no list');
    all.push(...list);
    if (list.length < 100) break;
  }
  return summarizeReleases(all);
}

/**
 * The release download counts: from the D1 cache when it was checked within
 * the hour (or within 10 minutes of a failure), else from GitHub (with
 * GITHUB_REPORTS_TOKEN when set). Never throws: a GitHub or cache failure is a
 * note next to the last counts (or an empty list).
 */
export async function releaseDownloads(now = Date.now()): Promise<Downloads> {
  let row: { body: string; fetched_at: string; checked_at: string; error: string } | null = null;
  try {
    row = await queryFirst('SELECT body, fetched_at, checked_at, error FROM github_cache WHERE key = ?', [DOWNLOADS_KEY]);
  } catch {
    return downloadsOf([], '', 'download counts are not available (the github_cache table is missing: apply migration 0026)');
  }
  const cached = (): ReleaseDownloads[] => {
    try {
      return row?.body ? parseCachedReleases(JSON.parse(row.body)) : [];
    } catch {
      return [];
    }
  };
  const checked = row?.checked_at ? Date.parse(row.checked_at) : 0;
  const wait = row?.error ? DOWNLOADS_RETRY_MS : DOWNLOADS_TTL_MS;
  if (row && now - checked < wait) {
    return downloadsOf(cached(), row.fetched_at, row.error ? `GitHub was not reachable (${row.error}); showing the last counts` : undefined);
  }
  const stamp = new Date(now).toISOString();
  try {
    const releases = await fetchReleases();
    const body = JSON.stringify(releases);
    await exec(
      `INSERT INTO github_cache (key, body, fetched_at, checked_at, error) VALUES (?, ?, ?, ?, '')
       ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at, checked_at = excluded.checked_at, error = ''`,
      [DOWNLOADS_KEY, body, stamp, stamp],
    ).catch(() => {});
    return downloadsOf(releases, stamp);
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 120) || 'fetch failed';
    await exec(
      `INSERT INTO github_cache (key, checked_at, error) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error`,
      [DOWNLOADS_KEY, stamp, error],
    ).catch(() => {});
    const releases = cached();
    return downloadsOf(
      releases,
      row?.fetched_at ?? '',
      releases.length ? `GitHub was not reachable (${error}); showing the last counts` : `download counts are not available right now (GitHub: ${error})`,
    );
  }
}
