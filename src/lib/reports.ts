// src/lib/reports.ts — app reports: rate limiting (D1 counters), the GitHub
// issue on akshaynexus/OneiOS with the server-held GITHUB_REPORTS_TOKEN, and
// the public row shape. The pure parts (field parsing, the identifier scan,
// the issue-state mapping) live in src/lib/reportscan.ts.

import { queryFirst, exec } from '@/lib/db';
import { syncLinkedIssues } from './reportIssueSync';
import { HttpError, env, nowIso, randomTokenString, sha256Hex } from '@/lib/auth';
import { clientIp, rateLimitsOff } from '@/lib/ratelimit';
import { runtimeEngine } from '@/lib/reportLabels';
import { unsupportedGpuReport } from './reportGpu';
import { leadingZeroBits, mapIssueState, type BundleFormat, type IssueState, type ReportAttestation } from '@/lib/reportscan';

/** The repo app reports are filed against. */
export const REPORTS_REPO = 'akshaynexus/OneiOS';
/** Re-file limits: per key 200/24 h (shared app key), per device_fp 5/24 h,
 * per caller IP 3/h (D1 counters on the reports table itself). */
export const REPORTS_PER_KEY_PER_DAY = 200;
export const REPORTS_PER_DEVICE_PER_DAY = 5;
export const REPORTS_PER_IP_PER_HOUR = 3;
export const REPORT_POW_DIFFICULTY = 16;
export const REPORT_CHALLENGE_TTL_MS = 10 * 60 * 1000;

export interface ReportRow {
  id: number;
  device_slug: string | null;
  app_version: string;
  runtime_version: string;
  device_model: string;
  device_name?: string | null;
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
  metrics?: string;
  device_fp?: string;
  attested?: number;
  created_at: string;
  updated_at: string;
}

export const REPORTS_SELECT = 'SELECT reports.*, (SELECT name FROM devices WHERE slug = reports.device_slug) AS device_name FROM reports';

/** The public shape (never the bundle key, the ip_hash, device_fp or the key id). */
export interface Report {
  id: number;
  device_slug: string | null;
  device_model: string;
  device_name: string | null;
  app_version: string;
  runtime_version: string;
  broken_excerpt: string;
  has_bundle: boolean;
  attested: boolean;
  metrics: Record<string, unknown> | null;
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

function parseStoredMetrics(raw: string | undefined): Record<string, unknown> | null {
  if (!raw || raw === '{}') return null;
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0) {
      return v as Record<string, unknown>;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Public-safe subset of telemetry: aggregate stats only (no time-series samples, raw error/panic lines, or config). */
export function publicMetrics(raw: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!raw) return null;
  const m = raw as Record<string, any>;
  const out: Record<string, unknown> = {};
  const engine = runtimeEngine(m.runtime_engine);
  if (engine) out.runtime_engine = engine;
  if (typeof m.duration_s === 'number') out.duration_s = m.duration_s;
  if (m.fps && typeof m.fps === 'object') {
    const fps: Record<string, unknown> = {};
    for (const k of ['avg', 'min', 'max']) if (typeof m.fps[k] === 'number') fps[k] = m.fps[k];
    if (Object.keys(fps).length) out.fps = fps;
  }
  if (m.temp && typeof m.temp === 'object') {
    const temp: Record<string, unknown> = {};
    for (const k of ['soc_avg_c', 'soc_max_c', 'case_max_c', 'battery_max_c', 'peak_level']) {
      if (typeof m.temp[k] === (k === 'peak_level' ? 'string' : 'number')) temp[k] = m.temp[k];
    }
    if (Object.keys(temp).length) out.temp = temp;
  }
  if (m.battery && typeof m.battery === 'object') {
    const bat: Record<string, unknown> = {};
    for (const k of ['discharge_avg_ma', 'discharge_peak_ma']) if (typeof m.battery[k] === 'number') bat[k] = m.battery[k];
    if (Object.keys(bat).length) out.battery = bat;
  }
  if (m.faults && typeof m.faults === 'object') {
    const faults: Record<string, unknown> = {};
    for (const k of ['panics', 'kernel_faults', 'host_faults', 'jetsam', 'crashes']) {
      if (typeof m.faults[k] === 'number') faults[k] = m.faults[k];
    }
    if (Object.keys(faults).length) out.faults = faults;
  }
  if (Array.isArray(m.worked)) {
    const worked = m.worked.filter((part) => typeof part === 'string');
    if (worked.length) out.worked = worked;
  }
  return Object.keys(out).length ? out : null;
}

export function mapReport(r: ReportRow, excerptOf: (t: string) => string, admin = false): Report {
  const fullMetrics = parseStoredMetrics(r.metrics);
  return {
    id: r.id,
    device_slug: r.device_slug,
    device_model: r.device_model,
    device_name: r.device_name ?? null,
    app_version: r.app_version,
    runtime_version: r.runtime_version,
    broken_excerpt: excerptOf(r.broken),
    has_bundle: Boolean(r.bundle_key),
    attested: Boolean(r.attested),
    metrics: admin ? fullMetrics : publicMetrics(fullMetrics),
    issue_state: storedIssueState(r.issue_state),
    issue_url: r.issue_url,
    issue_number: r.issue_number,
    created_at: r.created_at,
  };
}

export function mapReportDetail(r: ReportRow, excerptOf: (t: string) => string, admin = false): ReportDetail {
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
  return { ...mapReport(r, excerptOf, admin), works: r.works, broken: r.broken, changed: r.changed, settings, redactions };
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
export async function checkReportRate(keyId: number | null, ipHash: string, deviceFp = ''): Promise<void> {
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
  if (deviceFp) {
    const since = new Date(now - 24 * 3600 * 1000).toISOString();
    const n = await queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM reports WHERE device_fp = ? AND created_at > ?', [deviceFp, since]);
    if (Number(n?.n ?? 0) >= REPORTS_PER_DEVICE_PER_DAY) {
      throw tooMany(`up to ${REPORTS_PER_DEVICE_PER_DAY} reports per device per 24 h; retry tomorrow`, 24 * 3600);
    }
  }
  const since = new Date(now - 3600 * 1000).toISOString();
  const n = await queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ? AND created_at > ?', [ipHash, since]);
  if (Number(n?.n ?? 0) >= REPORTS_PER_IP_PER_HOUR) {
    throw tooMany(`up to ${REPORTS_PER_IP_PER_HOUR} reports per IP per hour; retry in an hour`, 3600);
  }
}

/* ------------------------------------------------------------------ */
/* Cryptographic anti-spam challenge & SHA-256 PoW verification        */
/* ------------------------------------------------------------------ */

function challengeSecret(): string {
  return env('REPORTS_IP_SALT') || env('PASSWORD_PEPPER') || 'iosonand-reports';
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function issueReportChallenge(): Promise<{ nonce: string; difficulty: number; expires_at: string; sig: string }> {
  const nonce = randomTokenString(16);
  const rawDiff = env('REPORTS_POW_DIFFICULTY');
  const parsed = rawDiff ? Number.parseInt(rawDiff, 10) : NaN;
  const difficulty = Number.isFinite(parsed) && parsed >= 8 && parsed <= 24 ? parsed : REPORT_POW_DIFFICULTY;
  const expires_at = new Date(Date.now() + REPORT_CHALLENGE_TTL_MS).toISOString();
  const sig = await hmacHex(challengeSecret(), `oneios-challenge-v1:${nonce}:${difficulty}:${expires_at}`);
  return { nonce, difficulty, expires_at, sig };
}

/**
 * Verify a signed challenge + single-use nonce + SHA-256 Hashcash PoW bound to
 * `(device_fp, bundleSha256, metricsSha256)`. Records the nonce in D1 so it
 * cannot be replayed.
 */
export async function verifyReportAttestation(
  att: ReportAttestation,
  bundleSha256: string,
  metricsSha256: string,
): Promise<void> {
  const expectedSig = await hmacHex(challengeSecret(), `oneios-challenge-v1:${att.nonce}:${att.difficulty}:${att.expires_at}`);
  if (expectedSig !== att.sig) {
    throw new HttpError(403, 'invalid challenge signature', 'request a fresh challenge from GET /api/reports/challenge');
  }
  if (Date.parse(att.expires_at) < Date.now()) {
    throw new HttpError(400, 'challenge expired', 'request a fresh challenge from GET /api/reports/challenge');
  }
  const preimage = `oneios-report-v1:${att.nonce}:${att.device_fp}:${bundleSha256}:${metricsSha256}:${att.counter}`;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(preimage)));
  if (leadingZeroBits(digest) < att.difficulty) {
    throw new HttpError(403, 'invalid proof-of-work', 'solve the challenge with oneios-tool against the exact bundle and metrics');
  }
  // Single-use nonce enforcement (atomic primary key insert).
  try {
    await exec('INSERT INTO report_nonces (nonce, used_at) VALUES (?, ?)', [att.nonce, nowIso()]);
  } catch {
    throw new HttpError(409, 'challenge already used', 'request a fresh challenge from GET /api/reports/challenge');
  }
  // Opportunistic cleanup of nonces older than 24 h.
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  await exec('DELETE FROM report_nonces WHERE used_at < ?', [cutoff]);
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

export function unsupportedGpuError(): HttpError {
  return new HttpError(
    422,
    'This GPU cannot run OneiOS hardware Metal. For Mali, see OneiOS #549. No new report is needed.',
    'Do not retry this upload. Follow https://github.com/akshaynexus/OneiOS/issues/549 for Mali support.',
    undefined,
    'unsupported_gpu',
  );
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
  metrics?: Record<string, unknown>;
  attested?: boolean;
  hasBundle: boolean;
  reportUrl: string;
}

/** `[app-report] <model>: <first ~60 chars of broken>`; falls back sanely. */
export function issueTitle(input: { deviceModel: string; broken: string }): string {
  const who = input.deviceModel || 'OneiOS report';
  const what = input.broken.trim() ? input.broken.replace(/\s+/g, ' ').trim().slice(0, 60) : 'general report';
  return `[app-report] ${who}: ${what}`;
}

function telemetryMarkdown(metrics: Record<string, unknown> | undefined): string {
  if (!metrics || Object.keys(metrics).length === 0) return '';
  const m = metrics as Record<string, any>;
  const lines: string[] = [];
  if (m.duration_s != null) lines.push(`- Session duration: ${m.duration_s} s`);
  if (m.fps?.avg != null) {
    const range = m.fps.min != null && m.fps.max != null ? ` (min ${m.fps.min}, max ${m.fps.max})` : '';
    lines.push(`- FPS: ${m.fps.avg} avg${range}`);
  }
  if (m.temp?.soc_max_c != null || m.temp?.battery_max_c != null || m.temp?.case_max_c != null) {
    const parts = [
      m.temp.soc_max_c != null ? `SoC max ${m.temp.soc_max_c} C` : '',
      m.temp.case_max_c != null ? `case max ${m.temp.case_max_c} C` : '',
      m.temp.battery_max_c != null ? `battery max ${m.temp.battery_max_c} C` : '',
      m.temp.peak_level ? `peak level ${m.temp.peak_level}` : '',
    ].filter(Boolean);
    lines.push(`- Thermal: ${parts.join(', ')}`);
  }
  if (m.battery?.discharge_avg_ma != null) {
    const peak = m.battery.discharge_peak_ma != null ? `, peak ${m.battery.discharge_peak_ma} mA` : '';
    lines.push(`- Battery discharge: ${m.battery.discharge_avg_ma} mA avg${peak}`);
  }
  if (m.faults) {
    lines.push(
      `- Faults: ${m.faults.panics ?? 0} panic(s), ${m.faults.kernel_faults ?? 0} kernel fault(s), ${m.faults.host_faults ?? 0} host fault(s), ${m.faults.jetsam ?? 0} jetsam, ${m.faults.crashes ?? 0} task death(s)`,
    );
  }
  return lines.length ? `## Telemetry\n\n${lines.join('\n')}\n` : '';
}

/** The issue body: the three sections, the environment, telemetry, redaction counts
 * and the note that logs live on the tracker (admin-downloadable). */
export function issueBody(input: IssueBodyInput): string {
  const section = (heading: string, text: string): string => `## ${heading}\n\n${text.trim() || '_not stated_'}\n`;
  const env = [
    `- Device model: ${input.deviceModel || 'not stated'}`,
    `- Device on the tracker: ${input.deviceSlug ? `[${input.deviceSlug}](${input.reportUrl.replace(/\/reports\/.*$/, `/device/${input.deviceSlug}`)})` : 'not stated'}`,
    `- App version: ${input.appVersion || 'not stated'}`,
    `- Runtime version: ${input.runtimeVersion || 'not stated'}`,
    `- Attestation: ${input.attested ? 'verified (oneios-tool PoW)' : 'none'}`,
  ];
  if (input.settings.length) env.push('- Settings:', ...input.settings.map((s) => `  - ${s.replace(/^[\s-]+/, '')}`));
  const redacted = Object.entries(input.redactions);
  const redactionLine = redacted.length
    ? redacted.map(([k, n]) => `${k}: ${n}`).join(', ')
    : 'the app reported no redaction counts';
  const bundleNote = input.hasBundle
    ? `Redactions applied by the app before upload (${redactionLine}). The log bundle is stored on the tracker and is downloadable only by a tracker admin; it is never public.\n`
    : 'No log bundle was attached to this report.\n';
  const telem = telemetryMarkdown(input.metrics);
  return [
    section('Broken', input.broken),
    section('Works', input.works),
    section('Changed', input.changed),
    `## Environment\n\n${env.join('\n')}\n`,
    ...(telem ? [telem] : []),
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
  // Recheck here so a retry of an older report cannot open a duplicate.
  if (unsupportedGpuReport(input)) throw unsupportedGpuError();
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

/** Scheduled refresh for the dashboard and report lists, including reopens. */
export async function syncReportIssues(): Promise<void> {
  const headers = githubHeaders(githubToken());
  await syncLinkedIssues({ queryFirst, exec }, REPORTS_REPO, (url) =>
    fetch(url, { headers, signal: AbortSignal.timeout(15_000) }),
  );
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
    const state = mapIssueState(body?.state, body?.state_reason);
    return body?.number === issueNumber && !body.pull_request && state !== 'unknown' ? state : null;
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
  const at = nowIso();
  const state = await fetchIssueState(r.issue_number);
  if (!state) return r;
  await exec(
    `UPDATE reports SET issue_state = ?1, issue_synced_at = ?2,
        updated_at = CASE WHEN issue_state <> ?1 THEN ?2 ELSE updated_at END
      WHERE id = ?3 AND issue_number = ?4 AND (issue_synced_at IS NULL OR issue_synced_at < ?2)`,
    [state, at, r.id, r.issue_number],
  );
  return loadReport(String(r.id));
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
