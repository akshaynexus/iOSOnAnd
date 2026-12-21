// src/lib/deviceProfiles.ts — DB, R2, rate limiting, and mapping helpers for
// private, admin-only OneOS device profile & session submissions.

import { exec, queryFirst } from '@/lib/db';
import { HttpError, nowIso } from '@/lib/auth';
import { rateLimitsOff } from '@/lib/ratelimit';
import { mediaBucket } from '@/lib/media';
import { runtimeEngine } from '@/lib/reportLabels';
import {
  type LogVerificationResult,
  type ProfileInfo,
  type ProfileKind,
  type SessionInfo,
} from '@/lib/deviceProfileVerify';

export const PROFILES_PER_KEY_PER_DAY = 200;
export const PROFILES_PER_DEVICE_PER_DAY = 20;
export const PROFILES_PER_IP_PER_HOUR = 10;

export interface DeviceProfileRow {
  id: number;
  report_id: number | null;
  kind: string;
  device_slug: string | null;
  device_name?: string | null;
  device_model: string;
  app_version: string;
  runtime_version: string;
  runtime_engine: string;
  form_factor: string;
  matched_base: string;
  soc: string;
  device_fp: string;
  boot_verified: number;
  returned_cleanly: number;
  profile_info: string;
  session_info: string;
  log_verification: string;
  redactions: string;
  bundle_key: string;
  bundle_bytes: number;
  bundle_sha256: string;
  key_id: number | null;
  key_prefix: string;
  ip_hash: string;
  created_at: string;
  updated_at: string;
  report_issue_number?: number | null;
  report_issue_url?: string | null;
  report_issue_state?: string | null;
}

export const DEVICE_PROFILES_SELECT = `
SELECT p.*,
       (SELECT name FROM devices WHERE slug = p.device_slug) AS device_name,
       r.issue_number AS report_issue_number,
       r.issue_url AS report_issue_url,
       r.issue_state AS report_issue_state
FROM device_profile_submissions p
LEFT JOIN reports r ON r.id = p.report_id`;

export interface AdminDeviceProfileSummary {
  id: number;
  report_id: number | null;
  kind: ProfileKind | string;
  device_slug: string | null;
  device_name: string | null;
  device_model: string;
  app_version: string;
  runtime_version: string;
  runtime_engine: string;
  form_factor: string;
  matched_base: string;
  soc: string;
  boot_verified: boolean;
  returned_cleanly: boolean;
  warnings_count: number;
  warnings: string[];
  has_bundle: boolean;
  bundle_bytes: number;
  bundle_sha256: string;
  report_issue_number: number | null;
  report_issue_url: string;
  report_issue_state: string | null;
  created_at: string;
}

export interface AdminDeviceProfileDetail extends AdminDeviceProfileSummary {
  device_fp: string;
  key_prefix: string;
  profile_info: ProfileInfo;
  session_info: SessionInfo;
  log_verification: LogVerificationResult;
  redactions: Record<string, number>;
  updated_at: string;
}

function parseJsonObject<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as T;
  } catch {
    /* ignore */
  }
  return fallback;
}

const EMPTY_VERIFICATION: LogVerificationResult = {
  has_redaction_manifest: false,
  has_session_log: false,
  runtime_version: null,
  runtime_engine: null,
  host_line: null,
  boot_verified: false,
  boot_markers: [],
  returned_cleanly: false,
  device_mode_from_log: null,
  log_files: [],
  warnings: [],
};

export function mapAdminDeviceProfileSummary(r: DeviceProfileRow): AdminDeviceProfileSummary {
  const ver = parseJsonObject<LogVerificationResult>(r.log_verification, EMPTY_VERIFICATION);
  const warnings = Array.isArray(ver.warnings) ? ver.warnings.filter((x): x is string => typeof x === 'string') : [];
  return {
    id: r.id,
    report_id: r.report_id ?? null,
    kind: r.kind,
    device_slug: r.device_slug ?? null,
    device_name: r.device_name ?? null,
    device_model: r.device_model,
    app_version: r.app_version,
    runtime_version: r.runtime_version,
    runtime_engine: r.runtime_engine,
    form_factor: r.form_factor,
    matched_base: r.matched_base,
    soc: r.soc,
    boot_verified: Boolean(r.boot_verified),
    returned_cleanly: Boolean(r.returned_cleanly),
    warnings_count: warnings.length,
    warnings,
    has_bundle: Boolean(r.bundle_key),
    bundle_bytes: Number(r.bundle_bytes || 0),
    bundle_sha256: r.bundle_sha256,
    report_issue_number: r.report_issue_number ?? null,
    report_issue_url: r.report_issue_url ?? '',
    report_issue_state: r.report_issue_state ?? null,
    created_at: r.created_at,
  };
}

export function mapAdminDeviceProfileDetail(r: DeviceProfileRow): AdminDeviceProfileDetail {
  const ver = { ...EMPTY_VERIFICATION, ...parseJsonObject<Partial<LogVerificationResult>>(r.log_verification, {}) };
  const profileInfo = parseJsonObject<ProfileInfo>(r.profile_info, {});
  const sessionInfo = parseJsonObject<SessionInfo>(r.session_info, {});
  const redactionsRaw = parseJsonObject<Record<string, unknown>>(r.redactions, {});
  const redactions: Record<string, number> = {};
  for (const [k, v] of Object.entries(redactionsRaw)) {
    if (typeof v === 'number' && Number.isFinite(v)) redactions[k] = v;
  }
  return {
    ...mapAdminDeviceProfileSummary(r),
    device_fp: r.device_fp,
    key_prefix: r.key_prefix,
    profile_info: profileInfo,
    session_info: sessionInfo,
    log_verification: ver,
    redactions,
    updated_at: r.updated_at,
  };
}

export async function loadDeviceProfile(id: string): Promise<DeviceProfileRow> {
  if (!/^\d{1,15}$/.test(id)) throw new HttpError(404, 'unknown device profile', 'profile ids are numeric');
  const row = await queryFirst<DeviceProfileRow>(`${DEVICE_PROFILES_SELECT} WHERE p.id = ?`, [Number(id)]);
  if (!row) throw new HttpError(404, 'unknown device profile', 'GET /api/admin/device-profiles lists submissions');
  return row;
}

export function profileBundleKey(stamp: string, random: string): string {
  return `device-profiles/${stamp}-${random}.zip`;
}

function tooMany(hint: string, retryAfter: number): HttpError {
  return new HttpError(429, 'rate limited', hint, { 'retry-after': String(Math.max(1, retryAfter)) });
}

export async function checkDeviceProfileRate(keyId: number | null, ipHash: string, deviceFp = ''): Promise<void> {
  if (rateLimitsOff()) return;
  const now = Date.now();
  if (keyId != null) {
    const since = new Date(now - 24 * 3600 * 1000).toISOString();
    const n = await queryFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM device_profile_submissions WHERE key_id = ? AND created_at > ?',
      [keyId, since],
    );
    if (Number(n?.n ?? 0) >= PROFILES_PER_KEY_PER_DAY) {
      throw tooMany(`up to ${PROFILES_PER_KEY_PER_DAY} profile submissions per key per 24 h`, 24 * 3600);
    }
  }
  if (deviceFp) {
    const since = new Date(now - 24 * 3600 * 1000).toISOString();
    const n = await queryFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM device_profile_submissions WHERE device_fp = ? AND created_at > ?',
      [deviceFp, since],
    );
    if (Number(n?.n ?? 0) >= PROFILES_PER_DEVICE_PER_DAY) {
      throw tooMany(`up to ${PROFILES_PER_DEVICE_PER_DAY} profile submissions per device per 24 h`, 24 * 3600);
    }
  }
  const since = new Date(now - 3600 * 1000).toISOString();
  const n = await queryFirst<{ n: number }>(
    'SELECT COUNT(*) AS n FROM device_profile_submissions WHERE ip_hash = ? AND created_at > ?',
    [ipHash, since],
  );
  if (Number(n?.n ?? 0) >= PROFILES_PER_IP_PER_HOUR) {
    throw tooMany(`up to ${PROFILES_PER_IP_PER_HOUR} profile submissions per IP per hour`, 3600);
  }
}

export interface InsertDeviceProfileInput {
  report_id?: number | null;
  kind: ProfileKind;
  device_slug: string | null;
  device_model: string;
  app_version: string;
  runtime_version: string;
  profile_info: ProfileInfo;
  session_info: SessionInfo;
  log_verification: LogVerificationResult;
  redactions: Record<string, number>;
  device_fp: string;
  bundle_key: string;
  bundle_bytes: number;
  bundle_sha256: string;
  key_id: number | null;
  key_prefix: string;
  ip_hash: string;
}

export async function insertDeviceProfile(input: InsertDeviceProfileInput): Promise<DeviceProfileRow> {
  const formFactor = typeof input.profile_info.form_factor === 'string' ? input.profile_info.form_factor.trim().slice(0, 32) : '';
  const matchedBase = typeof input.profile_info.base === 'string' ? input.profile_info.base.trim().slice(0, 80) : '';
  const soc = typeof input.profile_info.soc === 'string'
    ? input.profile_info.soc.trim().slice(0, 120)
    : typeof input.profile_info.platform === 'string'
      ? input.profile_info.platform.trim().slice(0, 120)
      : '';
  const engine =
    input.log_verification.runtime_engine ??
    runtimeEngine(input.session_info.engine ?? input.profile_info.engine) ??
    '';
  const runtimeVersion = input.runtime_version || input.log_verification.runtime_version || '';
  const deviceModel =
    input.device_model ||
    (typeof input.profile_info.model === 'string' ? input.profile_info.model.trim().slice(0, 120) : '');
  const now = nowIso();
  const row = await queryFirst<DeviceProfileRow>(
    `INSERT INTO device_profile_submissions (
       report_id, kind, device_slug, device_model, app_version, runtime_version, runtime_engine,
       form_factor, matched_base, soc, device_fp, boot_verified, returned_cleanly,
       profile_info, session_info, log_verification, redactions,
       bundle_key, bundle_bytes, bundle_sha256, key_id, key_prefix, ip_hash,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING *`,
    [
      input.report_id ?? null,
      input.kind,
      input.device_slug,
      deviceModel,
      input.app_version,
      runtimeVersion,
      engine,
      formFactor,
      matchedBase,
      soc,
      input.device_fp,
      input.log_verification.boot_verified ? 1 : 0,
      input.log_verification.returned_cleanly ? 1 : 0,
      JSON.stringify(input.profile_info),
      JSON.stringify(input.session_info),
      JSON.stringify(input.log_verification),
      JSON.stringify(input.redactions),
      input.bundle_key,
      input.bundle_bytes,
      input.bundle_sha256,
      input.key_id,
      input.key_prefix,
      input.ip_hash,
      now,
      now,
    ],
  );
  if (!row) throw new HttpError(500, 'device profile creation failed', 'retry');
  return row;
}

/** Delete a profile submission and clean up its standalone R2 bundle (never delete a linked report's R2 bundle). */
export async function deleteDeviceProfile(row: DeviceProfileRow): Promise<void> {
  await exec('DELETE FROM device_profile_submissions WHERE id = ?', [row.id]);
  if (row.bundle_key && row.bundle_key.startsWith('device-profiles/')) {
    try {
      await mediaBucket().delete(row.bundle_key);
    } catch {
      /* best effort cleanup */
    }
  }
}
