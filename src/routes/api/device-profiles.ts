// POST /api/device-profiles — private, attested ingest of OneOS session info
// and automatic host profile info, protected by PoW attestation and server-side
// ZIP log verification. Never publicly readable: admins inspect submissions at
// /api/admin/device-profiles and /admin/profiles.

import { createFileRoute } from '@tanstack/react-router';
import { queryAll, queryFirst } from '@/lib/db';
import { HttpError, authInfo, json, nowIso, randomTokenString, requireUser } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { mediaBucket } from '@/lib/media';
import {
  REPORT_BUNDLE_MAX,
  ReportScanLimitError,
  detectBundleFormat,
  matchDeviceSlug,
  scanBundleArchive,
} from '@/lib/reportscan';
import { reportIpHash, verifyReportAttestation } from '@/lib/reports';
import { parseProfileHeader, verifyBundleLogs } from '@/lib/deviceProfileVerify';
import { checkDeviceProfileRate, insertDeviceProfile, profileBundleKey } from '@/lib/deviceProfiles';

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

async function keyPrefix(tokenId: number | null): Promise<string> {
  if (tokenId == null) return '';
  const r = await queryFirst<{ prefix: string }>('SELECT prefix FROM api_tokens WHERE rowid = ?', [tokenId]);
  return r?.prefix ?? '';
}

async function handlePost({ request }: ApiCtx): Promise<Response> {
  await requireUser(request); // 401/403 and report:write scope before reading body

  const ct = (request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  if (ct !== 'application/zip') {
    throw new HttpError(
      415,
      'application/zip required',
      'send the redacted ZIP bundle as Content-Type: application/zip with base64 JSON in X-OneiOS-Profile',
    );
  }

  const len = request.headers.get('content-length');
  if (len === null || !/^\d+$/.test(len)) {
    throw new HttpError(411, 'content-length required', 'send the ZIP bundle with an exact Content-Length header');
  }
  const declared = Number(len);
  if (declared === 0) {
    throw new HttpError(400, 'empty ZIP', 'a redacted ZIP log bundle is required');
  }
  if (declared > REPORT_BUNDLE_MAX) {
    throw new HttpError(413, 'file too large', 'ZIP bundles are limited to 100 MB');
  }

  const parsedHeader = parseProfileHeader(request.headers.get('x-oneios-profile') || '');
  if (!parsedHeader.ok) {
    throw new HttpError(400, parsedHeader.error, parsedHeader.hint);
  }
  const meta = parsedHeader.value;
  if (!meta.attestation) {
    throw new HttpError(400, 'attestation required', 'solve GET /api/reports/challenge and include attestation in X-OneiOS-Profile');
  }
  if (!meta.attestation.bundle_sha256) {
    throw new HttpError(400, 'attestation.bundle_sha256 required', 'include the 64-hex SHA-256 of the ZIP in attestation.bundle_sha256');
  }

  let deviceSlug = meta.device_slug;
  if (deviceSlug) {
    if (!(await queryFirst('SELECT slug FROM devices WHERE slug = ?', [deviceSlug]))) {
      throw new HttpError(404, 'unknown device', `device_slug must be a tracked device; "${deviceSlug}" is not one`);
    }
  } else {
    const modelHint = [meta.device_model, meta.profile_info.model, meta.profile_info.codename]
      .filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
      .join(' ');
    if (modelHint) {
      const devices = await queryAll<{ slug: string; model: string | null }>("SELECT slug, model FROM devices WHERE model != ''");
      deviceSlug = matchDeviceSlug(modelHint, devices);
    }
  }

  const a = await authInfo(request);
  const ipHash = await reportIpHash(request);
  await checkDeviceProfileRate(a.tokenId, ipHash, meta.attestation.device_fp);

  if (!request.body) throw new HttpError(400, 'empty ZIP', 'a redacted ZIP log bundle is required');
  const bundle = new Uint8Array(declared);
  let at = 0;
  for await (const chunk of request.body) {
    if (at + chunk.length > declared) throw new HttpError(400, 'ZIP size does not match Content-Length');
    bundle.set(chunk, at);
    at += chunk.length;
  }
  if (at !== declared) throw new HttpError(400, 'ZIP size does not match Content-Length');

  if (detectBundleFormat(bundle) !== 'zip') {
    throw new HttpError(400, 'not a valid zip bundle', 'the request body must be a valid ZIP archive (PK\\x03\\x04)');
  }

  let hits: string[];
  try {
    hits = await scanBundleArchive(bundle, 'zip');
  } catch (e) {
    if (e instanceof ReportScanLimitError) {
      throw new HttpError(413, 'bundle expands beyond the privacy scan limit', 'the redacted archive must unpack to at most 256 MiB');
    }
    throw new HttpError(400, 'corrupt zip bundle', 'the ZIP archive could not be unpacked cleanly');
  }
  if (hits.length) {
    throw new HttpError(
      422,
      'bundle failed the identifier check',
      `redact these before upload: ${hits.join(', ')}`,
    );
  }

  const bundleSha256 = await sha256HexOf(bundle);
  if (bundleSha256 !== meta.attestation.bundle_sha256) {
    throw new HttpError(
      422,
      'bundle sha256 mismatch',
      'SHA-256 of the uploaded ZIP does not match attestation.bundle_sha256',
    );
  }

  const metricsSha256 = meta.attestation.metrics_sha256 ?? '';
  await verifyReportAttestation(meta.attestation, bundleSha256, metricsSha256);

  let verification;
  try {
    verification = await verifyBundleLogs(bundle, {
      profileInfo: meta.profile_info,
      sessionInfo: meta.session_info,
      clientRuntimeVersion: meta.runtime_version,
    });
  } catch {
    throw new HttpError(400, 'corrupt zip bundle', 'unable to read log members from the ZIP archive');
  }

  if (!verification.has_redaction_manifest) {
    throw new HttpError(
      422,
      'missing redaction-manifest.txt',
      'the redacted ZIP bundle from oneios-tool serve log-bundle must include redaction-manifest.txt',
    );
  }
  if (meta.kind === 'device_test' && !verification.boot_verified) {
    throw new HttpError(
      422,
      'boot not verified in session log',
      'kind="device_test" requires xnuhost-session.log proving iOS booted (ikernel: started, scanout, Darwin Kernel Version, or display flushes)',
    );
  }

  const key = profileBundleKey(nowIso().slice(0, 10), randomTokenString(12));
  await mediaBucket().put(key, bundle, { httpMetadata: { contentType: 'application/zip' } });

  let row;
  try {
    row = await insertDeviceProfile({
      kind: meta.kind,
      device_slug: deviceSlug,
      device_model: meta.device_model,
      app_version: meta.app_version,
      runtime_version: meta.runtime_version,
      profile_info: meta.profile_info,
      session_info: meta.session_info,
      log_verification: verification,
      redactions: meta.redactions,
      device_fp: meta.attestation.device_fp,
      bundle_key: key,
      bundle_bytes: bundle.length,
      bundle_sha256: bundleSha256,
      key_id: a.tokenId,
      key_prefix: await keyPrefix(a.tokenId),
      ip_hash: ipHash,
    });
  } catch (e) {
    await mediaBucket().delete(key);
    throw e;
  }

  return json(
    {
      profile: {
        id: row.id,
        boot_verified: Boolean(row.boot_verified),
        has_bundle: Boolean(row.bundle_key),
        bundle_sha256: row.bundle_sha256,
        created_at: row.created_at,
      },
      verification: {
        boot_verified: verification.boot_verified,
        returned_cleanly: verification.returned_cleanly,
        runtime_version: verification.runtime_version,
        runtime_engine: verification.runtime_engine,
        warnings: verification.warnings,
      },
    },
    201,
  );
}

export const Route = createFileRoute('/api/device-profiles')({
  server: { handlers: apiHandlers({ POST: handlePost }) },
});
