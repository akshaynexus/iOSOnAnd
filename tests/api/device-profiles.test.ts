// tests/api/device-profiles.test.ts — private OneOS device profile & session
// ingest, server-side ZIP log verification, PoW attestation, private sidecar
// on POST /api/reports, and strictly admin-only read/delete/bundle routes.

import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import {
  PROFILE_HEADER_MAX,
  evaluateLogEvidence,
  generateRustDeviceStarter,
  parseProfileHeader,
  verifyBundleLogs,
} from '../../src/lib/deviceProfileVerify';
import {
  extractModelCandidates,
  formatCatalogName,
  pickBestCatalogName,
} from '../../src/lib/reportLabels';
import { leadingZeroBits, parseAttestation } from '../../src/lib/reportscan';
import { scopeAllows, scopeFor } from '../../src/lib/scopes';
import { adminLogin, call, localSql, signup, testIpHeaders, BASE, type Who } from './helpers';

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/* ------------------------------------------------------------------ */
/* Minimal ZIP builder (stored + deflate-raw, matching oneios-tool)   */
/* ------------------------------------------------------------------ */

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeZip(files: Record<string, string>, compress = true): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const raw = enc.encode(content);
    const crc = crc32(raw);
    const body = compress ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = compress ? 8 : 0;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, body);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    cdParts.push(cdh);

    offset += lfh.length + body.length;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(files).length, true);
  ev.setUint16(10, Object.keys(files).length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function sha256Hex(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function solvePoW(
  challenge: { nonce: string; difficulty: number; expires_at: string; sig: string },
  deviceFp: string,
  bundleSha256: string,
  metricsSha256 = '',
) {
  for (let counter = 0; counter < 5_000_000; counter++) {
    const preimage = `oneios-report-v1:${challenge.nonce}:${deviceFp}:${bundleSha256}:${metricsSha256}:${counter}`;
    const digest = new Uint8Array(createHash('sha256').update(preimage).digest());
    if (leadingZeroBits(digest) >= challenge.difficulty) {
      return {
        ...challenge,
        device_fp: deviceFp,
        bundle_sha256: bundleSha256,
        ...(metricsSha256 ? { metrics_sha256: metricsSha256 } : {}),
        counter,
      };
    }
  }
  throw new Error('PoW solve exceeded cap');
}

/* ------------------------------------------------------------------ */
/* Pure unit tests (no server needed)                                  */
/* ------------------------------------------------------------------ */

describe('device profile pure verification & helpers', () => {
  test('scopeFor maps POST /api/device-profiles to report:write and admin endpoints to read/all', () => {
    expect(scopeFor('POST', '/api/device-profiles')).toBe('report:write');
    expect(scopeAllows(['report:write'], scopeFor('POST', '/api/device-profiles'))).toBe(true);
    expect(scopeAllows(['status:write'], scopeFor('POST', '/api/device-profiles'))).toBe(false);
    expect(scopeFor('GET', '/api/admin/device-profiles')).toBe('read');
    expect(scopeFor('DELETE', '/api/admin/device-profiles/1')).toBe('all');
  });

  test('parseAttestation supports optional bundle_sha256 and metrics_sha256', () => {
    const sha = 'a'.repeat(64);
    const res = parseAttestation(
      JSON.stringify({
        nonce: 'abcdefghijkl1234',
        sig: 'b'.repeat(64),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        difficulty: 16,
        device_fp: '0123456789abcdef',
        counter: 42,
        bundle_sha256: sha.toUpperCase(),
      }),
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value?.bundle_sha256).toBe(sha);
    const bad = parseAttestation(
      JSON.stringify({
        nonce: 'abcdefghijkl1234',
        sig: 'b'.repeat(64),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        difficulty: 16,
        device_fp: '0123456789abcdef',
        counter: 42,
        bundle_sha256: 'not-a-hash',
      }),
    );
    expect(bad.ok).toBe(false);
  });

  test('parseProfileHeader validates base64 JSON, size limit, kind, and form_factor', () => {
    const payload = {
      kind: 'session_profile',
      app_version: '0.2.1',
      runtime_version: '0.1.95',
      device_model: 'SM-F966B',
      profile_info: {
        device: 'q7q',
        form_factor: 'fold-book',
        base: 's25-ultra',
        soc: 'SM8750',
        ram_mib: 12288,
        panels: ['s6e3hc6_cmd'],
        touch: ['sec_ts'],
      },
      session_info: {
        engine: 'ikernel',
        active_switches: ['--display-mode=cover'],
        device_checks: { boot: false, display: false, touch: false, return: true },
      },
    };
    const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    const parsed = parseProfileHeader(b64);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.kind).toBe('session_profile');
      expect(parsed.value.profile_info.form_factor).toBe('fold-book');
    }

    expect(parseProfileHeader('a'.repeat(PROFILE_HEADER_MAX + 1)).ok).toBe(false);
    const badForm = Buffer.from(JSON.stringify({ profile_info: { form_factor: 'tablet-ish' } })).toString('base64');
    expect(parseProfileHeader(badForm).ok).toBe(false);
    const badKind = Buffer.from(JSON.stringify({ kind: 'unknown_kind' })).toString('base64');
    expect(parseProfileHeader(badKind).ok).toBe(false);
  });

  test('verifyBundleLogs proves boot from xnuhost-session.log and flags spoofed claims / host-device=none', async () => {
    const bootedZip = makeZip({
      'redaction-manifest.txt': 'redacted serial=2\n',
      'summary.txt': 'runtime_version: 0.1.95\nhost-device=s24-ultra\n',
      'xnuhost-session.log': [
        'oneios-host: host-device=s24-ultra engine=ikernel',
        'ikernel: started',
        'Darwin Kernel Version 24.0.0: arm64',
        'ikernel: scanout: 1440x3120 display flushes=128',
        'xnuhost: returned cleanly',
      ].join('\n'),
      'return.outcome': 'clean\n',
    });

    const v1 = await verifyBundleLogs(bootedZip, {
      profileInfo: { device: 's24-ultra', engine: 'ikernel' },
      sessionInfo: { engine: 'ikernel', device_checks: { boot: true, display: true, touch: true, return: true } },
      clientRuntimeVersion: '0.1.95',
    });
    expect(v1.has_redaction_manifest).toBe(true);
    expect(v1.has_session_log).toBe(true);
    expect(v1.boot_verified).toBe(true);
    expect(v1.returned_cleanly).toBe(true);
    expect(v1.runtime_engine).toBe('ikernel');
    expect(v1.runtime_version).toBe('0.1.95');
    expect(v1.device_mode_from_log).toBe('s24-ultra');
    expect(v1.warnings).toEqual([]);

    // Spoofed unbooted ZIP (Issue #480 style): client claims boot+display+return, but log has host-device=none and no boot proof
    const spoofed = evaluateLogEvidence({
      logFiles: ['redaction-manifest.txt', 'xnuhost-session.log', 'return.outcome'],
      hasRedactionManifest: true,
      hasSessionLog: true,
      sessionLogText: 'oneios-host: host-device=none engine=xnu\nfailed to acquire drm master\n',
      returnOutcomeText: 'failed: timeout',
      summaryText: 'runtime_version: 0.1.94',
      profileInfo: { device: 'none', engine: 'ikernel' },
      sessionInfo: { engine: 'ikernel', device_checks: { boot: true, display: true, return: true } },
      clientRuntimeVersion: '0.1.99',
    });
    expect(spoofed.boot_verified).toBe(false);
    expect(spoofed.returned_cleanly).toBe(false);
    expect(spoofed.warnings.some((w) => w.includes('host-device=none'))).toBe(true);
    expect(spoofed.warnings.some((w) => w.includes('device_checks.boot'))).toBe(true);
    expect(spoofed.warnings.some((w) => w.includes('device_checks.return'))).toBe(true);
    expect(spoofed.warnings.some((w) => w.includes('engine'))).toBe(true);
    expect(spoofed.warnings.some((w) => w.includes('runtime_version'))).toBe(true);
  });

  test('generateRustDeviceStarter produces valid Rust struct snippet', () => {
    const code = generateRustDeviceStarter(
      {
        device: 'fold8',
        model: 'SM-F966B',
        codename: 'q7q',
        board: 'sun',
        soc: 'SM8750',
        form_factor: 'fold-book',
        base: 's25-ultra',
        base_by: 'soc',
        takeover: 'drm-lease',
        engine: 'ikernel',
        metal: 'vulkan',
        panels: ['panel_inner', 'panel_cover'],
        touch: ['sec_ts'],
      },
      { boot_verified: false },
    );
    expect(code).toContain('pub const Q7Q: Device = Device {');
    expect(code).toContain('form_factor: "fold-book"');
    expect(code).toContain('base: Some("s25-ultra")');
    expect(code).toContain('UNVERIFIED');
  });

  test('modelLookup resolves non-Samsung model numbers like NX809J cleanly from catalog rows', () => {
    expect(extractModelCandidates('NX809J · Android 16 (36)')).toEqual(['NX809J']);
    expect(extractModelCandidates('SM-S938B (pa3q) · Android 16')).toEqual(['SM-S938B (pa3q)', 'SM-S938B', 'pa3q']);
    expect(formatCatalogName('REDMAGIC', 'REDMAGIC 11 Pro+')).toBe('REDMAGIC 11 Pro+');
    expect(formatCatalogName('OnePlus', '13')).toBe('OnePlus 13');
    expect(
      pickBestCatalogName([
        { brand: 'ZTE', name: '红魔11 Pro游戏手机' },
        { brand: 'REDMAGIC', name: 'REDMAGIC 11 Pro+' },
      ]),
    ).toBe('REDMAGIC 11 Pro+');
  });
});

/* ------------------------------------------------------------------ */
/* Live tracker integration tests                                      */
/* ------------------------------------------------------------------ */

const createdProfileIds: number[] = [];
const createdReportIds: number[] = [];
const createdUserIds: number[] = [];

async function serverUp(): Promise<boolean> {
  try {
    const r = await fetch(`${BASE}/api/areas`);
    return r.ok;
  } catch {
    return false;
  }
}

describe('device profiles API (live tracker)', async () => {
  const up = await serverUp();
  if (!up) {
    test.skip('tracker not running', () => {});
    return;
  }

  let adminWho: Who = {};
  let plainWho: Who = {};
  let reportKey = '';

  afterAll(async () => {
    for (const id of createdProfileIds) {
      await call('DELETE', `/api/admin/device-profiles/${id}`, { who: adminWho }).catch(() => {});
    }
    const sqls: string[] = [];
    if (createdReportIds.length) {
      sqls.push(`DELETE FROM device_profile_submissions WHERE report_id IN (${createdReportIds.join(',')})`);
      sqls.push(`DELETE FROM reports WHERE id IN (${createdReportIds.join(',')})`);
    }
    if (createdUserIds.length) {
      sqls.push(`DELETE FROM api_tokens WHERE user_id IN (${createdUserIds.join(',')})`);
      sqls.push(`DELETE FROM sessions WHERE user_id IN (${createdUserIds.join(',')})`);
      sqls.push(`DELETE FROM users WHERE id IN (${createdUserIds.join(',')})`);
    }
    sqls.push(`DELETE FROM changelog WHERE who LIKE '%${RUN}%' OR summary LIKE '%${RUN}%'`);
    localSql(sqls.join('; '));
  }, 15_000);

  test('setup admin + non-admin user with report:write API key', async () => {
    adminWho = await adminLogin();
    const plain = await signup('dp', RUN, `pw-${RUN}-profiles-test`);
    plainWho = plain.who;
    createdUserIds.push(plain.id);
    const keyRes = await call('POST', '/api/tokens', {
      who: plainWho,
      body: { name: `dp-key-${RUN}`, scopes: ['report:write'] },
    });
    expect(keyRes.status).toBe(201);
    reportKey = keyRes.body.token;
  });

  test('POST /api/device-profiles accepts verified device_test, rejects unbooted device_test (422), stores unbooted session_profile', async () => {
    const fp = createHash('sha256').update(`fp-${RUN}`).digest('hex').slice(0, 32);

    // 1. Boot-verified device_test -> 201
    const goodZip = makeZip({
      'redaction-manifest.txt': 'serial=1\n',
      'summary.txt': 'runtime_version: 0.1.95\nhost-device=s24-ultra\n',
      'xnuhost-session.log': 'host-device=s24-ultra engine=ikernel\nikernel: started\nikernel: scanout: 1440x3120\n',
      'return.outcome': 'clean\n',
    });
    const goodSha = sha256Hex(goodZip);
    const ch1 = (await call('GET', '/api/reports/challenge', { who: { token: reportKey } })).body;
    const att1 = solvePoW(ch1, fp, goodSha);
    const hdr1 = Buffer.from(
      JSON.stringify({
        kind: 'device_test',
        app_version: '0.2.5',
        runtime_version: '0.1.95',
        device_model: 'SM-S928B',
        device_slug: 's24-ultra',
        attestation: att1,
        redactions: { serial: 1 },
        profile_info: {
          device: 's24-ultra',
          takeover: 'drm',
          engine: 'ikernel',
          metal: true,
          form_factor: 'slab',
          base: 's24-ultra',
          base_by: 'exact',
          soc: 'SM8650',
          ram_mib: 12288,
          panels: ['s6e3hc5'],
          touch: ['sec_ts'],
          raw_host_info: 'SECRET_PRIVATE_HOST_DUMP',
        },
        session_info: {
          staged: true,
          engine: 'ikernel',
          active_switches: ['--metal'],
          device_checks: { boot: true, display: true, touch: true, return: true },
        },
      }),
      'utf8',
    ).toString('base64');

    const r1 = await fetch(`${BASE}/api/device-profiles`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(goodZip.length),
        'x-oneios-profile': hdr1,
      },
      body: goodZip,
    });
    expect(r1.status).toBe(201);
    const b1: any = await r1.json();
    expect(b1.profile.boot_verified).toBe(true);
    expect(b1.profile.has_bundle).toBe(true);
    expect(b1.profile.bundle_sha256).toBe(goodSha);
    expect(b1.verification.boot_verified).toBe(true);
    expect(b1.verification.returned_cleanly).toBe(true);
    expect(b1.verification.runtime_engine).toBe('ikernel');
    createdProfileIds.push(b1.profile.id);

    // Replaying the same nonce -> 409
    const rReplay = await fetch(`${BASE}/api/device-profiles`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(goodZip.length),
        'x-oneios-profile': hdr1,
      },
      body: goodZip,
    });
    expect(rReplay.status).toBe(409);

    // 2. Unbooted kind="device_test" -> 422
    const unbootedZip = makeZip({
      'redaction-manifest.txt': 'serial=0\n',
      'xnuhost-session.log': 'host-device=none\nearly panic before boot\n',
    });
    const unbootedSha = sha256Hex(unbootedZip);
    const ch2 = (await call('GET', '/api/reports/challenge', { who: { token: reportKey } })).body;
    const att2 = solvePoW(ch2, fp, unbootedSha);
    const hdr2 = Buffer.from(
      JSON.stringify({
        kind: 'device_test',
        device_model: 'SM-F966B',
        attestation: att2,
        profile_info: { device: 'none', form_factor: 'fold-book', base: 's25-ultra', soc: 'SM8750' },
        session_info: { device_checks: { boot: true } },
      }),
    ).toString('base64');
    const r2 = await fetch(`${BASE}/api/device-profiles`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(unbootedZip.length),
        'x-oneios-profile': hdr2,
      },
      body: unbootedZip,
    });
    expect(r2.status).toBe(422);

    // 3. Unbooted kind="session_profile" -> 201 with boot_verified=false (for Fold8 debugging)
    const ch3 = (await call('GET', '/api/reports/challenge', { who: { token: reportKey } })).body;
    const att3 = solvePoW(ch3, fp, unbootedSha);
    const hdr3 = Buffer.from(
      JSON.stringify({
        kind: 'session_profile',
        device_model: 'SM-F966B',
        attestation: att3,
        profile_info: { device: 'none', form_factor: 'fold-book', base: 's25-ultra', soc: 'SM8750' },
        session_info: { device_checks: { boot: false } },
      }),
    ).toString('base64');
    const r3 = await fetch(`${BASE}/api/device-profiles`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(unbootedZip.length),
        'x-oneios-profile': hdr3,
      },
      body: unbootedZip,
    });
    expect(r3.status).toBe(201);
    const b3: any = await r3.json();
    expect(b3.profile.boot_verified).toBe(false);
    expect(b3.verification.warnings.some((w: string) => w.includes('host-device=none'))).toBe(true);
    createdProfileIds.push(b3.profile.id);

    // 4. Missing redaction-manifest.txt -> 422
    const noManifestZip = makeZip({ 'xnuhost-session.log': 'ikernel: started\n' });
    const noManifestSha = sha256Hex(noManifestZip);
    const ch4 = (await call('GET', '/api/reports/challenge', { who: { token: reportKey } })).body;
    const att4 = solvePoW(ch4, fp, noManifestSha);
    const hdr4 = Buffer.from(JSON.stringify({ kind: 'session_profile', attestation: att4 })).toString('base64');
    const r4 = await fetch(`${BASE}/api/device-profiles`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(noManifestZip.length),
        'x-oneios-profile': hdr4,
      },
      body: noManifestZip,
    });
    expect(r4.status).toBe(422);

    // 5. Bundle SHA-256 mismatch -> 422
    const ch5 = (await call('GET', '/api/reports/challenge', { who: { token: reportKey } })).body;
    const wrongSha = 'f'.repeat(64);
    const att5 = solvePoW(ch5, fp, wrongSha);
    const hdr5 = Buffer.from(JSON.stringify({ kind: 'session_profile', attestation: att5 })).toString('base64');
    const r5 = await fetch(`${BASE}/api/device-profiles`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(goodZip.length),
        'x-oneios-profile': hdr5,
      },
      body: goodZip,
    });
    expect(r5.status).toBe(422);
  });

  test('strict admin-only access on /api/admin/device-profiles*, bundle download, filters, and private POST /api/reports sidecar', async () => {
    const id = createdProfileIds[0];

    // Anonymous -> 401
    expect((await call('GET', '/api/admin/device-profiles')).status).toBe(401);
    expect((await call('GET', `/api/admin/device-profiles/${id}`)).status).toBe(401);
    expect((await call('GET', `/api/admin/device-profiles/${id}/bundle`)).status).toBe(401);
    expect((await call('DELETE', `/api/admin/device-profiles/${id}`)).status).toBe(401);

    // Non-admin user -> 403
    expect((await call('GET', '/api/admin/device-profiles', { who: plainWho })).status).toBe(403);
    expect((await call('GET', `/api/admin/device-profiles/${id}`, { who: plainWho })).status).toBe(403);
    expect((await call('GET', `/api/admin/device-profiles/${id}/bundle`, { who: plainWho })).status).toBe(403);
    expect((await call('DELETE', `/api/admin/device-profiles/${id}`, { who: plainWho })).status).toBe(403);

    // Admin list + filters -> 200
    const listFold = await call('GET', '/api/admin/device-profiles?form_factor=fold-book&boot_verified=0', { who: adminWho });
    expect(listFold.status).toBe(200);
    expect(listFold.body.profiles.some((p: any) => p.id === createdProfileIds[1])).toBe(true);
    expect(listFold.body.profiles.some((p: any) => p.id === id)).toBe(false);

    // Admin detail -> 200 with full private profile_info & session_info
    const det = await call('GET', `/api/admin/device-profiles/${id}`, { who: adminWho });
    expect(det.status).toBe(200);
    expect(det.body.profile.profile_info.raw_host_info).toBe('SECRET_PRIVATE_HOST_DUMP');
    expect(det.body.profile.log_verification.boot_verified).toBe(true);

    // Admin bundle download -> 200 with matching X-Bundle-SHA256
    const bdl = await call('GET', `/api/admin/device-profiles/${id}/bundle`, { who: adminWho, binary: true });
    expect(bdl.status).toBe(200);
    expect(sha256Hex(bdl.bytes!)).toBe(bdl.headers.get('x-bundle-sha256'));

    // Public /media/device-profiles/... -> 404
    const pubMedia = await fetch(`${BASE}/media/device-profiles/test.zip`);
    expect(pubMedia.status).toBe(404);

    // Private sidecar on POST /api/reports: stored privately, never exposed publicly
    const sidecarZip = makeZip({
      'redaction-manifest.txt': 'ok\n',
      'xnuhost-session.log': 'host-device=s24-ultra\nikernel: started\n',
      'return.outcome': 'clean\n',
    });
    const reportHdr = Buffer.from(
      JSON.stringify({
        broken: `sidecar test ${RUN}`,
        works: 'boot',
        device_model: 'SM-S928B',
        device_slug: 's24-ultra',
        profile_info: { device: 's24-ultra', form_factor: 'slab', base: 's24-ultra', raw_host_info: 'TOP_SECRET_SIDECAR_ONLY' },
        session_info: { engine: 'ikernel', device_checks: { boot: true } },
      }),
      'utf8',
    ).toString('base64');
    const repRes = await fetch(`${BASE}/api/reports`, {
      method: 'POST',
      headers: {
        ...testIpHeaders(),
        authorization: `Bearer ${reportKey}`,
        'content-type': 'application/zip',
        'content-length': String(sidecarZip.length),
        'x-oneios-report': reportHdr,
      },
      body: sidecarZip,
    });
    expect([201, 202]).toContain(repRes.status);
    const repBody: any = await repRes.json();
    const repId = repBody.report.id;
    createdReportIds.push(repId);
    expect(JSON.stringify(repBody)).not.toContain('TOP_SECRET_SIDECAR_ONLY');

    // Public GET /api/reports/:id never exposes profile_info/session_info
    const pubRep = await call('GET', `/api/reports/${repId}`);
    expect(pubRep.status).toBe(200);
    expect(JSON.stringify(pubRep.body)).not.toContain('TOP_SECRET_SIDECAR_ONLY');
    expect(pubRep.body.report.profile_info).toBeUndefined();
    expect(pubRep.body.report.session_info).toBeUndefined();

    // Admin GET /api/admin/device-profiles?report_id=<repId> finds the linked private sidecar
    const linked = await call('GET', `/api/admin/device-profiles?report_id=${repId}`, { who: adminWho });
    expect(linked.status).toBe(200);
    expect(linked.body.profiles.length).toBe(1);
    const linkedId = linked.body.profiles[0].id;
    createdProfileIds.push(linkedId);
    const linkedDet = await call('GET', `/api/admin/device-profiles/${linkedId}`, { who: adminWho });
    expect(linkedDet.status).toBe(200);
    expect(linkedDet.body.profile.profile_info.raw_host_info).toBe('TOP_SECRET_SIDECAR_ONLY');
    expect(linkedDet.body.profile.report_id).toBe(repId);
    expect(linkedDet.body.profile.boot_verified).toBe(true);
  });
});
