// /api/reports — app reports: a OneiOS problem with an optional log bundle,
// filed by the OneOS Android app.
// GET ?device= (slug, or untracked model) ?runtime= (release) ?state=
//   (open | closed | completed | unknown, comma list; fixed = completed) ?q=
//   (text, version, #id or issue number) ?bundle=1|0 ?attested=1|0
//   ?sort=newest|oldest|fps|faults ?limit= (default 50, max 500) ?offset=
//   (public, no bundle):
//   -> {reports: [Report], total, limit, offset, next}, newest first. A
//   Report is id, device_slug, device_model, app_version, runtime_version,
//   broken_excerpt, has_bundle, issue_state (open | closed | completed |
//   unknown), issue_url, issue_number, created_at.
// POST multipart/form-data (text fields BEFORE the optional file part) or
//   application/json (text-only report without a bundle):
//   works?, broken?, changed? (2000 characters each), app_version?,
//   runtime_version?, device_model? (120 each), device_slug? (must exist;
//   when omitted, matched best-effort from device_model), settings? (JSON
//   array of switch lines, 64 x 120), redactions? (JSON object of counts),
//   optional file = the zip (PK\x03\x04, from oneios-tool log bundle) or
//   gzip (1f 8b) log bundle (100 MB max). Login; a token needs report:write.
//   Checks, in order: 401/403, 411 no Content-Length (multipart), 413 over
//   100 MB, 415 bad content-type / not zip or gzip, 400 bad field / empty
//   text-only report, 422 unsupported_gpu for known devices or hardware
//   Metal capability refusals, 404 unknown device_slug, 429 rate limit
//   (200/key/24 h, 3/IP/h, D1 counters), 422 identifiers or GPU refusal
//   found in the decompressed bundle.
//   The bundle goes to R2 under reports/<stamp>-<random>.{zip,gz} (private:
//   the public /media/<key> route refuses the prefix; admins download it
//   through GET /api/reports/{id}/bundle). The GitHub issue on
//   akshaynexus/OneiOS is created with the server-held GITHUB_REPORTS_TOKEN:
//   201 {report} when it exists, 202 {report, warning} when it does not (no
//   token, or GitHub failed) — the report row stays with issue_state
//   'unknown' until an issue is linked.

import { modelLabel, phoneGroupKey } from '@/lib/reportLabels';
import { resolveCatalogNames } from '@/lib/modelLookup';
import { createFileRoute } from '@tanstack/react-router';
import { queryAll, queryFirst } from '@/lib/db';
import { HttpError, authInfo, json, nowIso, oneOf, paged, pageParams, randomTokenString, readJson, requireUser } from '@/lib/auth';
import { groupFilter } from '@/lib/reportGroups';
import { hasGpuRefusal, knownUnsupportedDevice, unsupportedGpuReport } from '@/lib/reportGpu';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { MultipartError, boundaryOf, parseMultipart } from '@/lib/multipart';
import { mediaBucket } from '@/lib/media';
import { appendChangelog } from '@/lib/changelog';
import {
  REPORT_BUNDLE_MAX,
  REPORT_FIELD_MAX,
  REPORT_RAW_METADATA_MAX,
  REPORT_REQUEST_MAX,
  ReportScanLimitError,
  REPORT_TEXT_MAX,
  detectBundleFormat,
  excerpt,
  matchDeviceSlug,
  parseAttestation,
  parseMetrics,
  parseRedactions,
  parseSettings,
  scanBundleArchive,
  type BundleFormat,
  type ReportAttestation,
} from '@/lib/reportscan';
import {
  REPORTS_SELECT,
  bundleContentType,
  bundleKey,
  checkReportRate,
  createReportIssue,
  mapReport,
  mapReportDetail,
  reportIpHash,
  unsupportedGpuError,
  verifyReportAttestation,
  type ReportRow,
} from '@/lib/reports';
import {
  parseProfileInfo,
  parseSessionInfo,
  verifyBundleLogs,
  type LogVerificationResult,
  type ProfileInfo,
  type SessionInfo,
} from '@/lib/deviceProfileVerify';
import { insertDeviceProfile } from '@/lib/deviceProfiles';

const REPORT_STATES = ['open', 'closed', 'completed', 'unknown'] as const;
const REPORT_SORTS: Record<string, string> = {
  newest: 'id DESC',
  oldest: 'id ASC',
  fps: "json_extract(metrics, '$.fps.avg') IS NULL, json_extract(metrics, '$.fps.avg') DESC, id DESC",
  faults: `(COALESCE(json_extract(metrics, '$.faults.panics'), 0) + COALESCE(json_extract(metrics, '$.faults.kernel_faults'), 0)
    + COALESCE(json_extract(metrics, '$.faults.host_faults'), 0)) DESC, id DESC`,
};

async function handleGet({ request }: ApiCtx): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const page = pageParams(sp, 50, 500);
  const device = sp.get('device')?.trim();
  const { clauses: where, values: vals } = groupFilter(device ? phoneGroupKey(device) : null, sp.get('runtime')?.trim() ?? null);
  const state = sp.get('state')?.trim();
  if (state) {
    const list = state === 'fixed' ? ['completed'] : state.split(',').map((x) => x.trim());
    for (const st of list) oneOf(REPORT_STATES, st, 'state');
    where.push(`issue_state IN (${list.map(() => '?').join(', ')})`);
    vals.push(...list);
  }
  const q = sp.get('q')?.trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      "(broken LIKE ? ESCAPE '\\' OR works LIKE ? ESCAPE '\\' OR changed LIKE ? ESCAPE '\\' OR device_model LIKE ? ESCAPE '\\' OR device_slug LIKE ? ESCAPE '\\' OR app_version LIKE ? ESCAPE '\\' OR runtime_version LIKE ? ESCAPE '\\' OR CAST(issue_number AS TEXT) = ? OR CAST(id AS TEXT) = ?)",
    );
    vals.push(like, like, like, like, like, like, like, q.replace(/^#/, ''), q.replace(/^#/, ''));
  }
  const flag = (name: string, sql: string) => {
    const v = sp.get(name);
    if (v === null || v === '') return;
    if (v !== '0' && v !== '1') throw new HttpError(400, `bad ${name}`, `${name} must be 1 or 0`);
    where.push(v === '1' ? sql : `NOT (${sql})`);
  };
  flag('bundle', "bundle_key != ''");
  flag('attested', 'attested = 1');
  const sortKey = sp.get('sort')?.trim() || 'newest';
  const order = REPORT_SORTS[sortKey];
  if (!order) throw new HttpError(400, 'bad sort', `sort must be one of: ${Object.keys(REPORT_SORTS).join(' | ')}`);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows, page: info } = await paged<ReportRow>(
    `${REPORTS_SELECT} ${w} ORDER BY ${order}`,
    `SELECT COUNT(*) AS n FROM reports ${w}`,
    vals,
    page,
  );
  const catalogNames = await resolveCatalogNames(rows.filter((r) => !r.device_name && r.device_model).map((r) => r.device_model));
  return json({
    reports: rows.map((r) =>
      mapReport(r.device_name ? r : { ...r, device_name: catalogNames.get(modelLabel(r.device_model)) ?? null }, (t) => excerpt(t)),
    ),
    ...info,
  });
}

interface ParsedReport {
  works: string;
  broken: string;
  changed: string;
  app_version: string;
  runtime_version: string;
  device_model: string;
  device_slug: string | null;
  settings: string[];
  redactions: Record<string, number>;
  metrics: Record<string, unknown>;
  metricsRaw: string;
  attestation: ReportAttestation | null;
  profile_info: ProfileInfo | null;
  session_info: SessionInfo | null;
}

/** Parse and check the text fields shared by all three upload formats. */
async function checkFields(fields: Record<string, string>): Promise<ParsedReport> {
  const capped = (key: string, max: number): string => {
    const v = fields[key] ?? '';
    if (v.length > max) throw new HttpError(400, `${key} too long`, `${key} is limited to ${max} characters`);
    return v;
  };
  const works = capped('works', REPORT_TEXT_MAX);
  const broken = capped('broken', REPORT_TEXT_MAX);
  const changed = capped('changed', REPORT_TEXT_MAX);
  const app_version = capped('app_version', REPORT_FIELD_MAX);
  const runtime_version = capped('runtime_version', REPORT_FIELD_MAX);
  const device_model = capped('device_model', REPORT_FIELD_MAX);
  let device_slug = capped('device_slug', 64) || null;
  const s = parseSettings(fields.settings ?? '');
  if (!s.ok) throw new HttpError(400, s.error, s.hint);
  const r = parseRedactions(fields.redactions ?? '');
  if (!r.ok) throw new HttpError(400, r.error, r.hint);
  const metricsRaw = (fields.metrics ?? '').trim();
  const m = parseMetrics(metricsRaw);
  if (!m.ok) throw new HttpError(400, m.error, m.hint);
  const att = parseAttestation(fields.attestation ?? '');
  if (!att.ok) throw new HttpError(400, att.error, att.hint);
  const hasProfileInfo = Boolean((fields.profile_info ?? '').trim());
  const prof = hasProfileInfo ? parseProfileInfo(fields.profile_info) : { ok: true as const, value: {} as ProfileInfo };
  if (!prof.ok) throw new HttpError(400, prof.error, prof.hint);
  const hasSessionInfo = Boolean((fields.session_info ?? '').trim());
  const sess = hasSessionInfo ? parseSessionInfo(fields.session_info) : { ok: true as const, value: {} as SessionInfo };
  if (!sess.ok) throw new HttpError(400, sess.error, sess.hint);
  if (unsupportedGpuReport({
    deviceModel: device_model, deviceSlug: device_slug, works, broken, changed,
    settings: s.value, metrics: m.value, profileInfo: prof.value, sessionInfo: sess.value,
  })) throw unsupportedGpuError();
  if (device_slug) {
    const device = await queryFirst<{ model: string | null }>('SELECT model FROM devices WHERE slug = ?', [device_slug]);
    if (!device) {
      throw new HttpError(404, 'unknown device', `device_slug must be a tracked device (GET /api/devices?q=); "${device_slug}" is not one`);
    }
    if (knownUnsupportedDevice(device.model)) throw unsupportedGpuError();
  } else if (device_model) {
    const devices = await queryAll<{ slug: string; model: string | null }>("SELECT slug, model FROM devices WHERE model != ''");
    const match = matchDeviceSlug(device_model, devices);
    // A best-effort substring match alone cannot identify a refused device.
    if (!knownUnsupportedDevice(match)) device_slug = match;
  }
  return {
    works,
    broken,
    changed,
    app_version,
    runtime_version,
    device_model,
    device_slug,
    settings: s.value,
    redactions: r.value,
    metrics: m.value,
    metricsRaw,
    attestation: att.value,
    profile_info: hasProfileInfo ? prof.value : null,
    session_info: hasSessionInfo ? sess.value : null,
  };
}

/** Normalize a JSON report body into the same string field map as multipart. */
function jsonBodyToFields(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ['works', 'broken', 'changed', 'app_version', 'runtime_version', 'device_model', 'device_slug']) {
    const v = raw[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string') throw new HttpError(400, `bad ${key}`, `${key} must be a string`);
    out[key] = v.trim();
  }
  if (raw.settings !== undefined && raw.settings !== null) {
    out.settings = typeof raw.settings === 'string' ? raw.settings.trim() : JSON.stringify(raw.settings);
  }
  if (raw.redactions !== undefined && raw.redactions !== null) {
    out.redactions = typeof raw.redactions === 'string' ? raw.redactions.trim() : JSON.stringify(raw.redactions);
  }
  if (raw.metrics !== undefined && raw.metrics !== null) {
    out.metrics = typeof raw.metrics === 'string' ? raw.metrics.trim() : JSON.stringify(raw.metrics);
  }
  if (raw.attestation !== undefined && raw.attestation !== null) {
    out.attestation = typeof raw.attestation === 'string' ? raw.attestation.trim() : JSON.stringify(raw.attestation);
  }
  if (raw.profile_info !== undefined && raw.profile_info !== null) {
    out.profile_info = typeof raw.profile_info === 'string' ? raw.profile_info.trim() : JSON.stringify(raw.profile_info);
  }
  if (raw.session_info !== undefined && raw.session_info !== null) {
    out.session_info = typeof raw.session_info === 'string' ? raw.session_info.trim() : JSON.stringify(raw.session_info);
  }
  return out;
}

async function handlePost({ request }: ApiCtx): Promise<Response> {
  const user = await requireUser(request); // 401 and the token scope before the body is read
  const ct = request.headers.get('content-type') || '';
  const isJson = ct.toLowerCase().includes('application/json');
  const isRawZip = ct.split(';', 1)[0].trim().toLowerCase() === 'application/zip';
  const boundary = isJson || isRawZip ? null : boundaryOf(ct);

  const a = await authInfo(request);
  const ipHash = await reportIpHash(request);

  let parsed: ParsedReport | null = null;
  let bundle: Uint8Array | null = null;
  let format: BundleFormat | null = null;

  if (isJson) {
    const raw = await readJson(request, 128 * 1024);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new HttpError(400, 'invalid body', 'send a JSON object with works, broken, changed, versions, settings');
    }
    parsed = await checkFields(jsonBodyToFields(raw as Record<string, unknown>));
    if (!parsed.works && !parsed.broken && !parsed.changed) {
      throw new HttpError(400, 'empty report', 'include at least one of works, broken, or changed when filing without a log bundle');
    }
    await checkReportRate(a.tokenId, ipHash);
  } else {
    const len = request.headers.get('content-length');
    if (len === null || !/^\d+$/.test(len)) {
      throw new HttpError(411, 'content-length required', 'send the bundle with a Content-Length header (curl -F and the app do)');
    }
    const declared = Number(len);
    if (declared > REPORT_REQUEST_MAX) {
      throw new HttpError(413, 'file too large', 'the request body is limited to 100 MB; use a raw ZIP for large reports');
    }
    if (isRawZip) {
      if (!request.body || declared === 0) throw new HttpError(400, 'empty ZIP');
      const header = request.headers.get('x-oneios-report') || '';
      if (!header || header.length > REPORT_RAW_METADATA_MAX) throw new HttpError(400, 'invalid ZIP report metadata');
      let fields: unknown;
      try {
        const raw = Uint8Array.from(atob(header), (c) => c.charCodeAt(0));
        fields = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      } catch {
        throw new HttpError(400, 'invalid ZIP report metadata');
      }
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        throw new HttpError(400, 'invalid ZIP report metadata');
      }
      parsed = await checkFields(jsonBodyToFields(fields as Record<string, unknown>));
      await checkReportRate(a.tokenId, ipHash);
      bundle = new Uint8Array(declared);
      let at = 0;
      for await (const chunk of request.body) {
        if (at + chunk.length > declared) throw new HttpError(400, 'ZIP size does not match Content-Length');
        bundle.set(chunk, at);
        at += chunk.length;
      }
      if (at !== declared) throw new HttpError(400, 'ZIP size does not match Content-Length');
    } else {
      if (!boundary || !request.body) {
        throw new HttpError(
          415,
          'multipart/form-data, application/zip, or application/json required',
          'send multipart/form-data (with optional zip/gzip file) or application/json (text-only report)',
        );
      }

      const fields: Record<string, string> = {};
      let archive: Uint8Array | null = null;
      let total = 0;
      let rateChecked = false;
      let sawFile = false;
      let lateFields = false;

      try {
        await parseMultipart(request.body, boundary, {
          field(name, value) {
            if (name in fields) throw new HttpError(400, `duplicate field ${name}`, 'send each field once');
            fields[name] = value.trim();
            if (sawFile) lateFields = true;
          },
          async fileStart(part) {
            if (part.name !== 'file') throw new HttpError(400, `unexpected file field ${part.name}`, 'send the file as the field "file"');
            if (sawFile) throw new HttpError(400, 'send only one file');
            sawFile = true;
            // Validate available fields and the rate limit before reading the bundle.
            parsed = await checkFields(fields);
            await checkReportRate(a.tokenId, ipHash);
            rateChecked = true;
            archive = new Uint8Array(declared);
          },
          async fileData(chunk) {
            if (total + chunk.length > REPORT_BUNDLE_MAX) throw new HttpError(413, 'file too large', 'bundles are limited to 100 MB');
            if (!archive || total + chunk.length > archive.length) throw new HttpError(400, 'file exceeds Content-Length');
            archive.set(chunk, total);
            total += chunk.length;
          },
          async fileEnd() {
            if (!total) throw new HttpError(400, 'empty file', 'the file part has no bytes');
          },
        });
      } catch (e) {
        if (e instanceof MultipartError) throw new HttpError(e.status, e.message, e.hint);
        throw e;
      }

      if (archive !== null) {
        // Never discard device or refusal evidence sent after the file.
        if (lateFields) parsed = await checkFields(fields);
        bundle = (archive as Uint8Array).subarray(0, total);
      } else {
        parsed = await checkFields(fields);
        if (!parsed.works && !parsed.broken && !parsed.changed) {
          throw new HttpError(400, 'empty report', 'include at least one of works, broken, or changed when filing without a log bundle');
        }
        if (!rateChecked) {
          await checkReportRate(a.tokenId, ipHash);
        }
      }
    }
  }

  let key = '';
  let sha256 = '';
  let bundleBytes = 0;

  if (bundle) {
    format = detectBundleFormat(bundle);
    if (!format || (isRawZip && format !== 'zip')) {
      throw new HttpError(
        415,
        'unsupported bundle format',
        'the file part must be a zip (50 4b 03 04) or gzip (1f 8b) archive',
      );
    }

    // Catch bundle-only refusals during the privacy scan, before any writes.
    let hits: string[];
    try {
      hits = await scanBundleArchive(bundle, format, (text) => {
        if (hasGpuRefusal(text)) throw unsupportedGpuError();
      });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (e instanceof ReportScanLimitError) {
        throw new HttpError(413, 'bundle expands beyond the privacy scan limit', 'the complete redacted archive must unpack to at most 256 MiB');
      }
      throw new HttpError(
        415,
        format === 'zip' ? 'not a valid zip bundle' : 'not a valid gzip bundle',
        `the file part must be a valid ${format} archive`,
      );
    }
    if (hits.length) {
      throw new HttpError(
        422,
        'bundle failed the identifier check',
        `the app must redact these before upload: ${hits.join(', ')}; redact and send the bundle again`,
      );
    }

    // Check attestation before retaining the compressed bytes in private storage.
    sha256 = await sha256HexOf(bundle);
    bundleBytes = bundle.length;
    key = bundleKey(nowIso().slice(0, 10), randomTokenString(12), format);
  }

  const p = parsed as ParsedReport;
  const deviceFp = p.attestation?.device_fp ?? '';
  let attested = 0;

  if (p.attestation) {
    // Re-check per-device quota before storing.
    await checkReportRate(a.tokenId, ipHash, deviceFp);
    const metricsSha = p.metricsRaw ? await sha256HexOf(new TextEncoder().encode(p.metricsRaw)) : '';
    await verifyReportAttestation(p.attestation, sha256, metricsSha);
    attested = 1;
  }
  if (bundle) await mediaBucket().put(key, bundle, { httpMetadata: { contentType: bundleContentType(key) } });

  let row: (ReportRow & { id: number }) | null = null;
  try {
    row = await queryFirst<ReportRow & { id: number }>(
      `INSERT INTO reports (device_slug, app_version, runtime_version, device_model, works, broken, changed,
                            settings, bundle_key, bundle_bytes, bundle_sha256, redactions, key_id, key_prefix, ip_hash,
                            metrics, device_fp, attested)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      [
        p.device_slug,
        p.app_version,
        p.runtime_version,
        p.device_model,
        p.works,
        p.broken,
        p.changed,
        JSON.stringify(p.settings),
        key,
        bundleBytes,
        sha256,
        JSON.stringify(p.redactions),
        a.tokenId,
        await keyPrefix(a.tokenId),
        ipHash,
        JSON.stringify(p.metrics),
        deviceFp,
        attested,
      ],
    );
  } catch (e) {
    if (key) await mediaBucket().delete(key);
    throw e;
  }
  if (!row) {
    if (key) await mediaBucket().delete(key);
    throw new HttpError(500, 'report creation failed', 'retry');
  }

  // Private sidecar: store optional profile_info / session_info privately in
  // device_profile_submissions linked by report_id. Never included in GitHub
  // issues or public /api/reports responses.
  if (p.profile_info || p.session_info) {
    let verification: LogVerificationResult;
    if (bundle && format === 'zip') {
      try {
        verification = await verifyBundleLogs(bundle, {
          profileInfo: p.profile_info ?? {},
          sessionInfo: p.session_info ?? {},
          clientRuntimeVersion: p.runtime_version,
        });
      } catch {
        verification = {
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
          warnings: ['failed to inspect ZIP log files'],
        };
      }
    } else {
      verification = {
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
        warnings: [bundle ? 'non-ZIP bundle not inspected for session log' : 'no bundle attached'],
      };
    }
    await insertDeviceProfile({
      report_id: row.id,
      kind: 'bug_report',
      device_slug: p.device_slug,
      device_model: p.device_model,
      app_version: p.app_version,
      runtime_version: p.runtime_version,
      profile_info: p.profile_info ?? {},
      session_info: p.session_info ?? {},
      log_verification: verification,
      redactions: p.redactions,
      device_fp: deviceFp,
      bundle_key: key,
      bundle_bytes: bundleBytes,
      bundle_sha256: sha256,
      key_id: a.tokenId,
      key_prefix: row.key_prefix,
      ip_hash: ipHash,
    });
  }

  const origin = new URL(request.url).origin;
  const reportUrl = `${origin}/reports/${row.id}`;
  const outcome = await createReportIssue({
    deviceModel: p.device_model,
    appVersion: p.app_version,
    runtimeVersion: p.runtime_version,
    deviceSlug: p.device_slug,
    works: p.works,
    broken: p.broken,
    changed: p.changed,
    settings: p.settings,
    redactions: p.redactions,
    metrics: p.metrics,
    attested: Boolean(attested),
    hasBundle: Boolean(key),
    reportUrl,
  });
  if (outcome.issue) {
    await queryFirst<ReportRow>(
      'UPDATE reports SET issue_number = ?, issue_url = ?, issue_state = ?, issue_synced_at = ?, updated_at = ? WHERE id = ? RETURNING *',
      [outcome.issue.number, outcome.issue.url, outcome.issue.state, nowIso(), nowIso(), row.id],
    );
    row = { ...row, issue_number: outcome.issue.number, issue_url: outcome.issue.url, issue_state: outcome.issue.state };
  }
  const bundleLabel = key ? `${Math.ceil(bundleBytes / 1024)} KB ${format} bundle` : 'no bundle';
  await appendChangelog(
    user.github_login ? `@${user.github_login}` : user.display_name || `user#${user.id}`,
    `app report #${row.id} filed${p.device_slug ? ` for ${p.device_slug}` : ''} (${bundleLabel}${outcome.issue ? `, issue #${outcome.issue.number}` : ', issue pending'})`,
  );
  const body: Record<string, unknown> = { report: mapReportDetail(row, (t) => excerpt(t)) };
  if (outcome.warning) body.warning = outcome.warning;
  return json(body, outcome.issue ? 201 : 202);
}

/** A token's prefix (which app key made the report), '' for sessions. */
async function keyPrefix(tokenId: number | null): Promise<string> {
  if (tokenId == null) return '';
  const r = await queryFirst<{ prefix: string }>('SELECT prefix FROM api_tokens WHERE rowid = ?', [tokenId]);
  return r?.prefix ?? '';
}

async function sha256HexOf(bytes: Uint8Array): Promise<string> {
  const cfCrypto = crypto as Crypto & {
    DigestStream?: new (algorithm: string) => WritableStream<Uint8Array> & { digest: Promise<ArrayBuffer> };
  };
  let digest: ArrayBuffer;
  if (cfCrypto.DigestStream) {
    const stream = new cfCrypto.DigestStream('SHA-256');
    const writer = stream.getWriter();
    for (let i = 0; i < bytes.length; i += 64 * 1024) await writer.write(bytes.subarray(i, i + 64 * 1024));
    await writer.close();
    digest = await stream.digest;
  } else {
    digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  }
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const Route = createFileRoute('/api/reports')({
  server: { handlers: apiHandlers({ GET: handleGet, POST: handlePost }) },
});
