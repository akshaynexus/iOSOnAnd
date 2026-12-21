// src/lib/telemetry.ts — opt-in session performance telemetry from the OneOS
// app (POST /api/telemetry): the row shapes, the per-device / per-IP quota and
// the per-runtime aggregate the developers read. Free text, log bundles and
// GitHub issues stay with app reports (src/lib/reports.ts); a telemetry row is
// only the attested metrics summary of one finished session.

import { queryAll, queryFirst } from '@/lib/db';
import { HttpError } from '@/lib/auth';
import { rateLimitsOff } from '@/lib/ratelimit';
import { publicMetrics } from '@/lib/reports';
import { modelLabel, runtimeEngine } from '@/lib/reportLabels';
import { resolveCatalogNames } from '@/lib/modelLookup';
import { FPS_MAX_SQL, groupFilter, PHONE_KEY, RUNTIME_VERSION } from '@/lib/reportGroups';

export const TELEMETRY_SELECT = 'SELECT telemetry.*, (SELECT name FROM devices WHERE slug = telemetry.device_slug) AS device_name FROM telemetry';
export const RUNTIME_ENGINE_SQL = `CASE WHEN json_extract(metrics, '$.runtime_engine') IN ('xnu', 'gunyah', 'ikernel')
                                        THEN json_extract(metrics, '$.runtime_engine') END`;

/** Quotas: a phone runs a handful of sessions a day; anything past these is a loop or abuse. */
export const TELEMETRY_PER_DEVICE_PER_DAY = 48;
export const TELEMETRY_PER_IP_PER_HOUR = 30;
export const TELEMETRY_PER_KEY_PER_DAY = 5000;

export interface TelemetryRow {
  id: number;
  device_slug: string | null;
  device_model: string;
  device_name?: string | null;
  app_version: string;
  runtime_version: string;
  settings: string;
  metrics: string;
  metrics_sha256: string;
  device_fp: string;
  key_id: number | null;
  key_prefix: string;
  ip_hash: string;
  created_at: string;
}

/** The public shape: aggregate metrics only (admins also get settings and the full metrics). */
export interface TelemetrySession {
  id: number;
  device_slug: string | null;
  device_model: string;
  device_name: string | null;
  app_version: string;
  runtime_version: string;
  metrics: Record<string, unknown> | null;
  settings?: string[];
  created_at: string;
}

function parseObject(raw: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) return v as Record<string, unknown>;
  } catch {
    /* ignore */
  }
  return null;
}

export function mapTelemetry(r: TelemetryRow, admin = false): TelemetrySession {
  const full = parseObject(r.metrics);
  const out: TelemetrySession = {
    id: r.id,
    device_slug: r.device_slug,
    device_model: r.device_model,
    device_name: r.device_name ?? null,
    app_version: r.app_version,
    runtime_version: r.runtime_version,
    metrics: admin ? full : publicMetrics(full),
    created_at: r.created_at,
  };
  if (admin) {
    try {
      const s: unknown = JSON.parse(r.settings || '[]');
      out.settings = Array.isArray(s) ? s.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      out.settings = [];
    }
  }
  return out;
}

function tooMany(hint: string, retryAfter: number): HttpError {
  return new HttpError(429, 'rate limited', hint, { 'retry-after': String(Math.max(1, retryAfter)) });
}

/** The telemetry quota, counted from the telemetry rows themselves (indexed). */
export async function checkTelemetryRate(keyId: number | null, ipHash: string, deviceFp: string): Promise<void> {
  if (rateLimitsOff()) return;
  const now = Date.now();
  const day = new Date(now - 24 * 3600 * 1000).toISOString();
  const hour = new Date(now - 3600 * 1000).toISOString();
  const count = async (sql: string, vals: unknown[]): Promise<number> =>
    Number((await queryFirst<{ n: number }>(sql, vals))?.n ?? 0);
  if (keyId != null && (await count('SELECT COUNT(*) AS n FROM telemetry WHERE key_id = ? AND created_at > ?', [keyId, day])) >= TELEMETRY_PER_KEY_PER_DAY) {
    throw tooMany(`up to ${TELEMETRY_PER_KEY_PER_DAY} sessions per key per 24 h`, 24 * 3600);
  }
  if ((await count('SELECT COUNT(*) AS n FROM telemetry WHERE device_fp = ? AND created_at > ?', [deviceFp, day])) >= TELEMETRY_PER_DEVICE_PER_DAY) {
    throw tooMany(`up to ${TELEMETRY_PER_DEVICE_PER_DAY} sessions per device per 24 h`, 24 * 3600);
  }
  if ((await count('SELECT COUNT(*) AS n FROM telemetry WHERE ip_hash = ? AND created_at > ?', [ipHash, hour])) >= TELEMETRY_PER_IP_PER_HOUR) {
    throw tooMany(`up to ${TELEMETRY_PER_IP_PER_HOUR} sessions per IP per hour`, 3600);
  }
}

/** One group of the developer view: sessions of one phone on one runtime version. */
export interface TelemetrySummary {
  device_key: string;
  device_slug: string | null;
  device_model: string;
  device_name: string | null;
  runtime_version: string;
  runtime_engine: ReturnType<typeof runtimeEngine>;
  sessions: number;
  devices: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
  soc_max_c: number | null;
  battery_max_c: number | null;
  discharge_avg_ma: number | null;
  panics: number;
  kernel_faults: number;
  host_faults: number;
  jetsam: number;
  crashes: number;
  duration_s: number;
  last_at: string;
}

function round1(v: number | null): number | null {
  return v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
}

/**
 * Per (phone, runtime version) aggregates over the newest sessions, computed in
 * D1 with json_extract so no row is shipped to the Worker. Newest groups first.
 */
export async function telemetrySummary(device: string | null, runtime: string | null, limit = 50): Promise<TelemetrySummary[]> {
  const { where, values } = groupFilter(device, runtime);
  const rows = await queryAll<Record<string, unknown>>(
    `SELECT ${PHONE_KEY} AS device_key, MAX(device_slug) AS device_slug, MAX(device_model) AS device_model,
            MAX((SELECT name FROM devices WHERE slug = telemetry.device_slug)) AS device_name,
            ${RUNTIME_VERSION} AS release_version,
            ${RUNTIME_ENGINE_SQL} AS runtime_engine,
            COUNT(*) AS sessions,
            COUNT(DISTINCT device_fp) AS devices,
            AVG(json_extract(metrics, '$.fps.avg')) AS fps_avg,
            MIN(json_extract(metrics, '$.fps.min')) AS fps_min,
            ${FPS_MAX_SQL},
            MAX(json_extract(metrics, '$.temp.soc_max_c')) AS soc_max_c,
            MAX(json_extract(metrics, '$.temp.battery_max_c')) AS battery_max_c,
            AVG(json_extract(metrics, '$.battery.discharge_avg_ma')) AS discharge_avg_ma,
            SUM(COALESCE(json_extract(metrics, '$.faults.panics'), 0)) AS panics,
            SUM(COALESCE(json_extract(metrics, '$.faults.kernel_faults'), 0)) AS kernel_faults,
            SUM(COALESCE(json_extract(metrics, '$.faults.host_faults'), 0)) AS host_faults,
            SUM(COALESCE(json_extract(metrics, '$.faults.jetsam'), 0)) AS jetsam,
            SUM(COALESCE(json_extract(metrics, '$.faults.crashes'), 0)) AS crashes,
            SUM(COALESCE(json_extract(metrics, '$.duration_s'), 0)) AS duration_s,
            MAX(created_at) AS last_at
       FROM telemetry ${where}
      GROUP BY device_key, release_version, runtime_engine
      ORDER BY last_at DESC, device_key, release_version, runtime_engine
      LIMIT ?`,
    [...values, limit],
  );
  const unresolved = rows
    .filter((r) => !(typeof r.device_name === 'string' && r.device_name) && typeof r.device_model === 'string' && r.device_model)
    .map((r) => String(r.device_model));
  const catalogNames = await resolveCatalogNames(unresolved);
  const num = (v: unknown): number | null => (v == null ? null : Number(v));
  return rows.map((r) => {
    const deviceModel = String(r.device_model ?? '');
    const deviceName = (typeof r.device_name === 'string' && r.device_name) || catalogNames.get(modelLabel(deviceModel)) || null;
    return {
      device_key: String(r.device_key),
      device_slug: (r.device_slug as string | null) ?? null,
      device_model: deviceModel,
      device_name: deviceName,
      runtime_version: String(r.release_version ?? ''),
      runtime_engine: runtimeEngine(r.runtime_engine),
      sessions: Number(r.sessions ?? 0),
      devices: Number(r.devices ?? 0),
      fps_avg: round1(num(r.fps_avg)),
      fps_min: round1(num(r.fps_min)),
      fps_max: round1(num(r.fps_max)),
      soc_max_c: round1(num(r.soc_max_c)),
      battery_max_c: round1(num(r.battery_max_c)),
      discharge_avg_ma: round1(num(r.discharge_avg_ma)),
      panics: Number(r.panics ?? 0),
      kernel_faults: Number(r.kernel_faults ?? 0),
      host_faults: Number(r.host_faults ?? 0),
      jetsam: Number(r.jetsam ?? 0),
      crashes: Number(r.crashes ?? 0),
      duration_s: Number(r.duration_s ?? 0),
      last_at: String(r.last_at ?? ''),
    };
  });
}
