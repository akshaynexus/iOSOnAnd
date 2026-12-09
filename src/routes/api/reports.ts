// /api/reports — app reports: a OneiOS problem with a log bundle, filed by
// the OneOS Android app.
// GET ?device= ?limit= (default 50, max 500) ?offset= (public, no bundle):
//   -> {reports: [Report], total, limit, offset, next}, newest first. A
//   Report is id, device_slug, device_model, app_version, runtime_version,
//   broken_excerpt, issue_state (open | closed | completed | unknown),
//   issue_url, issue_number, created_at.
// POST multipart/form-data, text fields BEFORE the file part: works?,
//   broken?, changed? (2000 characters each), app_version?, runtime_version?,
//   device_model? (120 each), device_slug? (must exist), settings? (JSON
//   array of switch lines, 64 x 120), redactions? (JSON object of counts),
//   then file = the gzipped log bundle (gzip magic, 32 MiB max). Login; a
//   token needs report:write. Checks, in order: 401/403, 411 no
//   Content-Length, 413 over 32 MiB, 415 not multipart / not gzip, 400 bad
//   field, 404 unknown device_slug, 429 rate limit (10/key/24 h, 3/IP/h,
//   D1 counters), 422 identifiers found in the decompressed bundle. The
//   bundle goes to R2 under reports/<stamp>-<random>.gz (private: the public
//   /media/<key> route refuses the prefix; admins download it through
//   GET /api/reports/{id}/bundle). The GitHub issue on
//   akshaynexus/OneiOS is created with the server-held GITHUB_REPORTS_TOKEN:
//   201 {report} when it exists, 202 {report, warning} when it does not (no
//   token, or GitHub failed) — the report row stays with issue_state
//   'unknown' and a later sync attaches it.

import { createFileRoute } from '@tanstack/react-router';
import { queryFirst } from '@/lib/db';
import { HttpError, authInfo, json, nowIso, paged, pageParams, randomTokenString, requireUser } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { MultipartError, boundaryOf, parseMultipart } from '@/lib/multipart';
import { mediaBucket } from '@/lib/media';
import { appendChangelog } from '@/lib/changelog';
import {
  REPORT_BUNDLE_MAX,
  REPORT_FIELD_MAX,
  REPORT_REQUEST_MAX,
  REPORT_SCAN_CHARS_MAX,
  REPORT_TEXT_MAX,
  excerpt,
  parseRedactions,
  parseSettings,
  scanChunk,
} from '@/lib/reportscan';
import {
  bundleKey,
  checkReportRate,
  createReportIssue,
  mapReport,
  mapReportDetail,
  reportIpHash,
  type ReportRow,
} from '@/lib/reports';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const page = pageParams(sp, 50, 500);
  const where: string[] = [];
  const vals: unknown[] = [];
  const device = sp.get('device')?.trim();
  if (device) {
    where.push('device_slug = ?');
    vals.push(device);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows, page: info } = await paged<ReportRow>(
    `SELECT * FROM reports ${w} ORDER BY id DESC`,
    `SELECT COUNT(*) AS n FROM reports ${w}`,
    vals,
    page,
  );
  return json({ reports: rows.map((r) => mapReport(r, (t) => excerpt(t))), ...info });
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
}

/** Parse and check the text fields (they must come before the file part). */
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
  const device_slug = capped('device_slug', 64) || null;
  if (device_slug && !(await queryFirst('SELECT slug FROM devices WHERE slug = ?', [device_slug]))) {
    throw new HttpError(404, 'unknown device', `device_slug must be a tracked device (GET /api/devices?q=); "${device_slug}" is not one`);
  }
  const s = parseSettings(fields.settings ?? '');
  if (!s.ok) throw new HttpError(400, s.error, s.hint);
  const r = parseRedactions(fields.redactions ?? '');
  if (!r.ok) throw new HttpError(400, r.error, r.hint);
  return { works, broken, changed, app_version, runtime_version, device_model, device_slug, settings: s.value, redactions: r.value };
}

async function handlePost({ request }: ApiCtx): Promise<Response> {
  const user = await requireUser(request); // 401 and the token scope before the body is read
  const len = request.headers.get('content-length');
  if (len === null || !/^\d+$/.test(len)) {
    throw new HttpError(411, 'content-length required', 'send the bundle with a Content-Length header (curl -F and the app do)');
  }
  if (Number(len) > REPORT_REQUEST_MAX) {
    throw new HttpError(413, 'file too large', 'bundles are limited to 32 MiB');
  }
  const boundary = boundaryOf(request.headers.get('content-type'));
  if (!boundary || !request.body) {
    throw new HttpError(415, 'multipart/form-data required', 'send multipart/form-data: works?, broken?, changed?, versions, device_slug?, settings?, redactions?, then file');
  }

  const a = await authInfo(request);
  const ipHash = await reportIpHash(request);
  const fields: Record<string, string> = {};
  let parsed: ParsedReport | null = null;
  let chunks: Uint8Array[] = [];
  let total = 0;
  let rateChecked = false;

  const free = (): void => {
    chunks = [];
  };

  try {
    await parseMultipart(request.body, boundary, {
      field(name, value) {
        if (name in fields) throw new HttpError(400, `duplicate field ${name}`, 'send each field once');
        fields[name] = value.trim();
      },
      async fileStart(part) {
        if (part.name !== 'file') throw new HttpError(400, `unexpected file field ${part.name}`, 'send the file as the field "file"');
        // All text fields are in by now (fields before file): validate them,
        // then the rate limit, before any bundle byte is read.
        parsed = await checkFields(fields);
        await checkReportRate(a.tokenId, ipHash);
        rateChecked = true;
      },
      async fileData(chunk) {
        total += chunk.length;
        if (total > REPORT_BUNDLE_MAX) throw new HttpError(413, 'file too large', 'bundles are limited to 32 MiB');
        chunks.push(chunk.slice());
      },
      async fileEnd() {
        if (!total) throw new HttpError(400, 'empty file', 'the file part has no bytes');
      },
    });
  } catch (e) {
    free();
    if (e instanceof MultipartError) throw new HttpError(e.status, e.message, e.hint);
    throw e;
  }
  if (!parsed) {
    free();
    throw new HttpError(400, 'file required', 'send the gzipped log bundle as the multipart field "file" (after the text fields)');
  }
  if (!rateChecked) {
    free();
    throw new HttpError(400, 'file required', 'send the gzipped log bundle as the multipart field "file" (after the text fields)');
  }

  // One buffer of the compressed bytes (32 MiB max).
  const bundle = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bundle.set(c, at);
    at += c.length;
  }
  free();

  if (bundle[0] !== 0x1f || bundle[1] !== 0x8b) {
    throw new HttpError(415, 'not a gzip bundle', 'the file part must be gzip data (it starts with 1f 8b)');
  }

  // Defense in depth: scan the decompressed text for surviving identifiers.
  const hits = await scanDecompressed(bundle);
  if (hits.length) {
    throw new HttpError(
      422,
      'bundle failed the identifier check',
      `the app must redact these before upload: ${hits.join(', ')}; redact and send the bundle again`,
    );
  }

  // Hash the stored (compressed) bytes, then put them in R2, private.
  const sha256 = await sha256HexOf(bundle);
  const key = bundleKey(nowIso().slice(0, 10), randomTokenString(12));
  await mediaBucket().put(key, bundle, { httpMetadata: { contentType: 'application/gzip' } });

  const p = parsed as ParsedReport;
  let row: (ReportRow & { id: number }) | null = null;
  try {
    row = await queryFirst<ReportRow & { id: number }>(
      `INSERT INTO reports (device_slug, app_version, runtime_version, device_model, works, broken, changed,
                            settings, bundle_key, bundle_bytes, bundle_sha256, redactions, key_id, key_prefix, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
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
        total,
        sha256,
        JSON.stringify(p.redactions),
        a.tokenId,
        await keyPrefix(a.tokenId),
        ipHash,
      ],
    );
  } catch (e) {
    await mediaBucket().delete(key);
    throw e;
  }
  if (!row) {
    await mediaBucket().delete(key);
    throw new HttpError(500, 'report creation failed', 'retry');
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
    reportUrl,
  });
  if (outcome.issue) {
    await queryFirst<ReportRow>(
      'UPDATE reports SET issue_number = ?, issue_url = ?, issue_state = ?, issue_synced_at = ?, updated_at = ? WHERE id = ? RETURNING *',
      [outcome.issue.number, outcome.issue.url, outcome.issue.state, nowIso(), nowIso(), row.id],
    );
    row = { ...row, issue_number: outcome.issue.number, issue_url: outcome.issue.url, issue_state: outcome.issue.state };
  }
  await appendChangelog(
    user.github_login ? `@${user.github_login}` : user.display_name || `user#${user.id}`,
    `app report #${row.id} filed${p.device_slug ? ` for ${p.device_slug}` : ''} (${Math.ceil(total / 1024)} KB bundle${outcome.issue ? `, issue #${outcome.issue.number}` : ', issue pending'})`,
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
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Decompress the gzip bundle and scan the text (capped); the categories of
 * anything identifier-shaped that survived the app's redaction. */
async function scanDecompressed(bundle: Uint8Array): Promise<string[]> {
  let stream: ReadableStream<Uint8Array>;
  try {
    stream = new Blob([bundle as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  } catch {
    throw new HttpError(415, 'not a gzip bundle', 'the file part must be valid gzip data');
  }
  const dec = new TextDecoder('utf-8', { fatal: false });
  const hits = new Set<string>();
  let carry = '';
  let scanned = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      scanned += value.length;
      const r = scanChunk(dec.decode(value, { stream: true }), carry);
      for (const h of r.hits) hits.add(h);
      carry = r.carry;
      if (scanned >= REPORT_SCAN_CHARS_MAX) break; // capped: enough scanned
    }
  } catch {
    throw new HttpError(415, 'not a gzip bundle', 'the file part must be valid gzip data');
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
  }
  return [...hits];
}

export const Route = createFileRoute('/api/reports')({
  server: { handlers: apiHandlers({ GET: handleGet, POST: handlePost }) },
});
