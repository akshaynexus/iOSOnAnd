// src/lib/reports.ts — app reports: rate limiting (D1 counters), the GitHub
// issue on akshaynexus/OneiOS with the server-held GITHUB_REPORTS_TOKEN, and
// the public row shape. The pure parts (field parsing, the identifier scan,
// the issue-state mapping) live in src/lib/reportscan.ts.

import { queryFirst, exec } from '@/lib/db';
import { HttpError, env, nowIso, sha256Hex } from '@/lib/auth';
import { clientIp, rateLimitsOff } from '@/lib/ratelimit';
import { mapIssueState, type BundleFormat, type IssueState } from '@/lib/reportscan';

/** The repo app reports are filed against. */
export const REPORTS_REPO = 'akshaynexus/OneiOS';
/** Re-file limits: per key 200/24 h (shared app key), per caller IP 3/h
 * (D1 counters on the reports table itself; no new table, no dependency). */
export const REPORTS_PER_KEY_PER_DAY = 200;
export const REPORTS_PER_IP_PER_HOUR = 3;

export interface ReportRow {
  id: number;
  device_slug: string | null;
  app_version: string;
  runtime_version: string;
  device_model: string;
  works: string;
  broken: string;
  changed: string;
  settings: string;
  bundle_key: string;
  bundle_bytes: number;
  bundle_sha256: string;
  redactions: string;
  issue_number: number | null;
  issue_url: string;
  issue_state: string;
  issue_synced_at: string | null;
  key_id: number | null;
  key_prefix: string;
  ip_hash: string;
  created_at: string;
  updated_at: string;
}

export const REPORTS_SELECT = 'SELECT * FROM reports';

/** The public shape (never the bundle key, the ip_hash or the key id). */
export interface Report {
  id: number;
  device_slug: string | null;
  device_model: string;
  app_version: string;
  runtime_version: string;
  broken_excerpt: string;
  has_bundle: boolean;
  issue_state: IssueState;
  issue_url: string;
  issue_number: number | null;
  created_at: string;
}

/** The single-report shape: the list fields plus the full report texts. */
export interface ReportDetail extends Report {
  works: string;
  broken: string;
  changed: string;
  settings: string[];
  redactions: Record<string, number>;
}

/** A stored issue_state as the public value; anything else is 'unknown'. */
function storedIssueState(s: string): IssueState {
  return s === 'open' || s === 'closed' || s === 'completed' ? s : 'unknown';
}

export function mapReport(r: ReportRow, excerptOf: (t: string) => string): Report {
  return {
    id: r.id,
    device_slug: r.device_slug,
    device_model: r.device_model,
    app_version: r.app_version,
    runtime_version: r.runtime_version,
    broken_excerpt: excerptOf(r.broken),
    has_bundle: Boolean(r.bundle_key),
    issue_state: storedIssueState(r.issue_state),
    issue_url: r.issue_url,
    issue_number: r.issue_number,
    created_at: r.created_at,
  };
}

export function mapReportDetail(r: ReportRow, excerptOf: (t: string) => string): ReportDetail {
  let settings: string[] = [];
  let redactions: Record<string, number> = {};
  try {
    const s: unknown = JSON.parse(r.settings || '[]');
    if (Array.isArray(s)) settings = s.filter((x): x is string => typeof x === 'string');
  } catch {
    /* keep [] */
  }
  try {
    const v: unknown = JSON.parse(r.redactions || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      redactions = Object.fromEntries(
        Object.entries(v as Record<string, unknown>).filter(([, n]) => typeof n === 'number'),
      ) as Record<string, number>;
    }
  } catch {
    /* keep {} */
  }
  return { ...mapReport(r, excerptOf), works: r.works, broken: r.broken, changed: r.changed, settings, redactions };
}

export async function loadReport(id: string): Promise<ReportRow> {
  if (!/^\d{1,15}$/.test(id)) throw new HttpError(404, 'unknown report', 'report ids are numeric');
  const r = await queryFirst<ReportRow>(`${REPORTS_SELECT} WHERE id = ?`, [Number(id)]);
  if (!r) throw new HttpError(404, 'unknown report', 'GET /api/reports lists reports');
  return r;
}

/* ------------------------------------------------------------------ */
/* Rate limiting: D1 counters on the reports table                     */
/* ------------------------------------------------------------------ */

/** Salted SHA-256 of the caller IP; the raw IP is never stored. */
export async function reportIpHash(req: Request): Promise<string> {
  const salt = env('REPORTS_IP_SALT') || env('PASSWORD_PEPPER') || 'iosonand-reports';
  return sha256Hex(`${salt}:${clientIp(req)}`);
}

function tooMany(hint: string, retryAfter: number): HttpError {
  return new HttpError(429, 'rate limited', hint, { 'retry-after': String(Math.max(1, retryAfter)) });
}

function keyPerDayLimit(): number {
  const raw = env('REPORTS_PER_KEY_PER_DAY');
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : REPORTS_PER_KEY_PER_DAY;
}

/**
 * The report quota, checked before the bundle is read: 200 per key per 24 h
 * (overrideable via REPORTS_PER_KEY_PER_DAY) and 3 per caller IP per hour.
 * Counted from the reports rows themselves (indexed), so no new table and no
 * binding are needed.
 */
export async function checkReportRate(keyId: number | null, ipHash: string): Promise<void> {
  if (rateLimitsOff()) return; // local test runs (RATE_LIMITS=off), like the other limits
  const now = Date.now();
  if (keyId != null) {
    const limit = keyPerDayLimit();
    const since = new Date(now - 24 * 3600 * 1000).toISOString();
    const n = await queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM reports WHERE key_id = ? AND created_at > ?', [keyId, since]);
    if (Number(n?.n ?? 0) >= limit) {
      throw tooMany(
        `up to ${limit} reports per key per 24 h; retry later or use another key`,
        24 * 3600,
      );
    }
  }
  const since = new Date(now - 3600 * 1000).toISOString();
  const n = await queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ? AND created_at > ?', [ipHash, since]);
  if (Number(n?.n ?? 0) >= REPORTS_PER_IP_PER_HOUR) {
    throw tooMany(`up to ${REPORTS_PER_IP_PER_HOUR} reports per IP per hour; retry in an hour`, 3600);
  }
}

/* ------------------------------------------------------------------ */
/* GitHub issue (server secret GITHUB_REPORTS_TOKEN)                   */
/* ------------------------------------------------------------------ */

export interface CreatedIssue {
  number: number;
  url: string;
  state: IssueState;
}

export interface IssueOutcome {
  issue: CreatedIssue | null;
  warning?: string;
}

function githubToken(): string | undefined {
  return env('GITHUB_REPORTS_TOKEN');
}

function githubHeaders(token: string | undefined): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'iOSOnAnd-tracker/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export interface IssueBodyInput {
  deviceModel: string;
  appVersion: string;
  runtimeVersion: string;
  deviceSlug: string | null;
  works: string;
  broken: string;
  changed: string;
  settings: string[];
  redactions: Record<string, number>;
  hasBundle: boolean;
  reportUrl: string;
}

/** `[app-report] <model>: <first ~60 chars of broken>`; falls back sanely. */
export function issueTitle(input: { deviceModel: string; broken: string }): string {
  const who = input.deviceModel || 'OneiOS report';
  const what = input.broken.trim() ? input.broken.replace(/\s+/g, ' ').trim().slice(0, 60) : 'general report';
  return `[app-report] ${who}: ${what}`;
}

/** The issue body: the three sections, the environment, the redaction counts
 * and the note that logs live on the tracker (admin-downloadable). */
export function issueBody(input: IssueBodyInput): string {
  const section = (heading: string, text: string): string => `## ${heading}\n\n${text.trim() || '_not stated_'}\n`;
  const env = [
    `- Device model: ${input.deviceModel || 'not stated'}`,
    `- Device on the tracker: ${input.deviceSlug ? `[${input.deviceSlug}](${input.reportUrl.replace(/\/reports\/.*$/, `/device/${input.deviceSlug}`)})` : 'not stated'}`,
    `- App version: ${input.appVersion || 'not stated'}`,
    `- Runtime version: ${input.runtimeVersion || 'not stated'}`,
  ];
  if (input.settings.length) env.push('- Settings:', ...input.settings.map((s) => `  - ${s.replace(/^[\s-]+/, '')}`));
  const redacted = Object.entries(input.redactions);
  const redactionLine = redacted.length
    ? redacted.map(([k, n]) => `${k}: ${n}`).join(', ')
    : 'the app reported no redaction counts';
  const bundleNote = input.hasBundle
    ? `Redactions applied by the app before upload (${redactionLine}). The log bundle is stored on the tracker and is downloadable only by a tracker admin; it is never public.\n`
    : 'No log bundle was attached to this report.\n';
  return [
    section('Broken', input.broken),
    section('Works', input.works),
    section('Changed', input.changed),
    `## Environment\n\n${env.join('\n')}\n`,
    bundleNote,
    `Report: ${input.reportUrl}`,
  ].join('\n');
}

/**
 * Create the GitHub issue with the `app-report` label (best effort: labels
 * that do not exist are ignored by GitHub). Returns the issue, or a warning
 * when GITHUB_REPORTS_TOKEN is unset or GitHub refused — the report row
 * stays (issue_state 'unknown') and a later sync or re-attach can fix it.
 */
export async function createReportIssue(input: IssueBodyInput): Promise<IssueOutcome> {
  const token = githubToken();
  if (!token) {
    return { issue: null, warning: 'issue not created: GITHUB_REPORTS_TOKEN is not set on the server; an admin can attach it later' };
  }
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${REPORTS_REPO}/issues`, {
      method: 'POST',
      headers: { ...githubHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: issueTitle(input),
        body: issueBody(input),
        labels: ['app-report'],
      }),
    });
  } catch (e) {
    return { issue: null, warning: `issue not created: github unreachable (${e instanceof Error ? e.message : String(e)})` };
  }
  if (!res.ok) {
    return { issue: null, warning: `issue not created: github answered ${res.status}; the report is stored and an admin can retry` };
  }
  let body: any;
  try {
    body = await res.json();
  } catch {
    return { issue: null, warning: 'issue not created: github returned bad JSON; the report is stored' };
  }
  if (typeof body?.number !== 'number' || typeof body?.html_url !== 'string') {
    return { issue: null, warning: 'issue not created: unexpected github response; the report is stored' };
  }
  return { issue: { number: body.number, url: body.html_url, state: 'open' } };
}

/** Fetch one issue's state (with the token when set, to avoid rate limits). */
export async function fetchIssueState(issueNumber: number): Promise<IssueState | null> {
  const token = githubToken();
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${REPORTS_REPO}/issues/${issueNumber}`, {
      headers: githubHeaders(token),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  try {
    const body: any = await res.json();
    return mapIssueState(body?.state, body?.state_reason);
  } catch {
    return null;
  }
}

const SYNC_EVERY_MS = 10 * 60 * 1000;

/**
 * Lazily refresh one report's issue state when its sync is older than
 * ~10 minutes; best-effort (a GitHub failure leaves the row as it is).
 * Returns the row as it now stands.
 */
export async function syncReportIssue(r: ReportRow): Promise<ReportRow> {
  if (r.issue_number == null) return r;
  const synced = r.issue_synced_at ? Date.parse(r.issue_synced_at) : NaN;
  if (Number.isFinite(synced) && Date.now() - synced < SYNC_EVERY_MS) return r;
  const state = await fetchIssueState(r.issue_number);
  if (!state) return r;
  const at = nowIso();
  await exec('UPDATE reports SET issue_state = ?, issue_synced_at = ?, updated_at = ? WHERE id = ?', [state, at, at, r.id]);
  return { ...r, issue_state: state, issue_synced_at: at, updated_at: at };
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

/** The private R2 key of a bundle: prefix reports/, under the MEDIA bucket
 * but never served by the public /media/<key> route (it refuses the prefix). */
export function bundleKey(stamp: string, random: string, format: BundleFormat = 'zip'): string {
  return `reports/${stamp}-${random}.${format === 'zip' ? 'zip' : 'gz'}`;
}

export function bundleContentType(key: string): string {
  return key.endsWith('.zip') ? 'application/zip' : 'application/gzip';
}

export function bundleFilename(id: number, key: string): string {
  return key.endsWith('.zip') ? `report-${id}.zip` : `report-${id}.gz`;
}

/** Count the reports (used by GET /api/reports and tests). */
export async function countReports(where?: string, params: unknown[] = []): Promise<number> {
  const n = await queryFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM reports ${where ?? ''}`, params);
  return Number(n?.n ?? 0);
}
