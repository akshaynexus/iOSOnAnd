// /api/telemetry — opt-in session performance telemetry from the OneOS app.
// GET ?device= (phone group key or legacy model) ?runtime= (release) ?limit= (default 50, max 500) ?offset= (public):
//   -> {sessions: [TelemetrySession], summary: [TelemetrySummary], total,
//   limit, offset, next}, newest first. A session's metrics are the public
//   aggregates (fps avg/min/max, peak temperatures, discharge, fault counts,
//   worked parts); admins also get the samples, the failed lines, the config
//   and the settings. summary groups the newest sessions per (phone, runtime
//   version, engine), including the highest recorded FPS in each group.
// POST application/json, login; a token needs report:write (the app's key):
//   {metrics (JSON string or object, required, 64 KiB), attestation (required:
//   the PoW from GET /api/reports/challenge solved over the metrics' SHA-256 by
//   `oneios-tool serve report-attest`), app_version?, runtime_version?,
//   device_model? (120 each), device_slug? (must exist; else matched from
//   device_model), settings? (JSON array of switch lines, 64 x 120)}.
//   No free text, no bundle, no GitHub issue. 201 {session} when stored,
//   200 {session, duplicate: true} when this device already sent these exact
//   metrics (the app re-sending a session), 400 bad field / no metrics / no
//   attestation, 403 bad signature or proof, 404 unknown device_slug, 409 used
//   challenge, 429 quota (48/device/24 h, 30/IP/h).

import { modelLabel, phoneGroupKey } from '@/lib/reportLabels';
import { resolveCatalogNames } from '@/lib/modelLookup';
import { createFileRoute } from '@tanstack/react-router';
import { queryAll, queryFirst } from '@/lib/db';
import { HttpError, authInfo, isAdmin, json, paged, pageParams, readJson, requireUser } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { REPORT_FIELD_MAX, matchDeviceSlug, parseAttestation, parseMetrics, parseSettings } from '@/lib/reportscan';
import { reportIpHash, verifyReportAttestation } from '@/lib/reports';
import { groupFilter } from '@/lib/reportGroups';
import { TELEMETRY_SELECT, checkTelemetryRate, mapTelemetry, telemetrySummary, type TelemetryRow } from '@/lib/telemetry';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const page = pageParams(sp, 50, 500);
  const filter = sp.get('device')?.trim();
  const device = filter ? phoneGroupKey(filter) : null;
  const runtime = sp.get('runtime')?.trim() ?? null;
  const { where, values: vals } = groupFilter(device, runtime);
  const { user } = await authInfo(request);
  const admin = !!user && isAdmin(user);
  const [{ rows, page: info }, summary] = await Promise.all([
    paged<TelemetryRow>(`${TELEMETRY_SELECT} ${where} ORDER BY id DESC`, `SELECT COUNT(*) AS n FROM telemetry ${where}`, vals, page),
    telemetrySummary(device, runtime),
  ]);
  const catalogNames = await resolveCatalogNames(rows.filter((r) => !r.device_name && r.device_model).map((r) => r.device_model));
  return json({
    sessions: rows.map((r) =>
      mapTelemetry(r.device_name ? r : { ...r, device_name: catalogNames.get(modelLabel(r.device_model)) ?? null }, admin),
    ),
    summary,
    ...info,
  });
}

function str(raw: Record<string, unknown>, key: string, max: number): string {
  const v = raw[key];
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new HttpError(400, `bad ${key}`, `${key} must be a string`);
  const t = v.trim();
  if (t.length > max) throw new HttpError(400, `${key} too long`, `${key} is limited to ${max} characters`);
  return t;
}

/** A JSON field that may come as a string (kept byte-exact, the attestation hashes it) or an object. */
function jsonText(raw: Record<string, unknown>, key: string): string {
  const v = raw[key];
  if (v === undefined || v === null) return '';
  return typeof v === 'string' ? v.trim() : JSON.stringify(v);
}

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function handlePost({ request }: ApiCtx): Promise<Response> {
  await requireUser(request); // 401/403 and the token scope before the body is read
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    throw new HttpError(415, 'application/json required', 'send the session metrics as a JSON object');
  }
  const body = await readJson(request, 128 * 1024);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid body', 'send a JSON object with metrics and attestation');
  }
  const raw = body as Record<string, unknown>;

  const metricsRaw = jsonText(raw, 'metrics');
  const m = parseMetrics(metricsRaw);
  if (!m.ok) throw new HttpError(400, m.error, m.hint);
  if (!Object.keys(m.value).length) {
    throw new HttpError(400, 'no metrics', 'metrics must hold at least one of duration_s, fps, temp, battery, faults');
  }
  const att = parseAttestation(jsonText(raw, 'attestation'));
  if (!att.ok) throw new HttpError(400, att.error, att.hint);
  if (!att.value) {
    throw new HttpError(400, 'attestation required', 'solve GET /api/reports/challenge with `oneios-tool serve report-attest` and send its attestation');
  }
  const s = parseSettings(jsonText(raw, 'settings'));
  if (!s.ok) throw new HttpError(400, s.error, s.hint);

  const app_version = str(raw, 'app_version', REPORT_FIELD_MAX);
  const runtime_version = str(raw, 'runtime_version', REPORT_FIELD_MAX);
  const device_model = str(raw, 'device_model', REPORT_FIELD_MAX);
  let device_slug = str(raw, 'device_slug', 64) || null;
  if (device_slug) {
    if (!(await queryFirst('SELECT slug FROM devices WHERE slug = ?', [device_slug]))) {
      throw new HttpError(404, 'unknown device', `device_slug must be a tracked device (GET /api/devices?q=); "${device_slug}" is not one`);
    }
  } else if (device_model) {
    const devices = await queryAll<{ slug: string; model: string | null }>("SELECT slug, model FROM devices WHERE model != ''");
    device_slug = matchDeviceSlug(device_model, devices);
  }

  const metricsSha = await sha256Hex(metricsRaw);
  const deviceFp = att.value.device_fp;
  const { tokenId, user } = await authInfo(request);
  const ipHash = await reportIpHash(request);
  const admin = !!user && isAdmin(user);

  // A re-send of the same session (same device, same metrics) is answered with the stored row before any quota.
  const dup = await queryFirst<TelemetryRow>('SELECT * FROM telemetry WHERE device_fp = ? AND metrics_sha256 = ?', [deviceFp, metricsSha]);
  if (dup) return json({ session: mapTelemetry(dup, admin), duplicate: true }, 200);

  await checkTelemetryRate(tokenId, ipHash, deviceFp);
  await verifyReportAttestation(att.value, '', metricsSha);

  const keyPrefix =
    tokenId == null ? '' : ((await queryFirst<{ prefix: string }>('SELECT prefix FROM api_tokens WHERE rowid = ?', [tokenId]))?.prefix ?? '');
  const row = await queryFirst<TelemetryRow>(
    `INSERT INTO telemetry (device_slug, device_model, app_version, runtime_version, settings, metrics, metrics_sha256,
                            device_fp, key_id, key_prefix, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(device_fp, metrics_sha256) DO NOTHING RETURNING *`,
    [device_slug, device_model, app_version, runtime_version, JSON.stringify(s.value), JSON.stringify(m.value), metricsSha, deviceFp, tokenId, keyPrefix, ipHash],
  );
  if (!row) {
    const again = await queryFirst<TelemetryRow>('SELECT * FROM telemetry WHERE device_fp = ? AND metrics_sha256 = ?', [deviceFp, metricsSha]);
    if (again) return json({ session: mapTelemetry(again, admin), duplicate: true }, 200);
    throw new HttpError(500, 'telemetry not stored', 'retry');
  }
  return json({ session: mapTelemetry(row, admin) }, 201);
}

export const Route = createFileRoute('/api/telemetry')({
  server: { handlers: apiHandlers({ GET: handleGet, POST: handlePost }) },
});
