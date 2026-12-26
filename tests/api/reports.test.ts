// tests/api/reports.test.ts — app reports.
//
// Pure parts (no tracker): the identifier scan (Luhn, serial-style lines,
// 40-hex), the field parsers, the issue-state mapping, the report:write
// scope and its rate-limit bucket.
//
// Tracker parts (TRACKER_URL, default http://127.0.0.1:3001; admin pair from
// ADMIN_EMAIL/ADMIN_PASSWORD or .dev.vars): auth and scope enforcement
// (report:write only POSTs /api/reports; a plain key cannot download a
// bundle; an admin can), the caps and refusals (404 device, 415 non-gzip,
// 422 identifier found), the public reads without the bundle, the private
// bundle download, and the per-IP 429. Every run uses a throwaway account
// and cleans up its reports and changelog rows on the local D1.

import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  detectBundleFormat,
  extractZipEntries,
  luhnValid,
  mapIssueState,
  matchDeviceSlug,
  parseMetrics,
  parseRedactions,
  parseSettings,
  REPORT_SCAN_BYTES_MAX,
  ReportScanLimitError,
  scanBundleArchive,
  scanBundleText,
} from '../../src/lib/reportscan';
import { scopeFor, scopeAllows } from '../../src/lib/scopes';
import { bucketFor } from '../../src/lib/ratebuckets';
import { phoneReportLabel, runtimeEngineLabel } from '../../src/lib/reportLabels';

const BASE = (process.env.TRACKER_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = `pw-${RUN}-correct-horse`;

/* ------------------------------------------------------------------ */
/* Pure: the identifier scan                                           */
/* ------------------------------------------------------------------ */

/** A Luhn check digit for `payload` (so a test number is valid by design). */
function luhnComplete(payload: string): string {
  for (let d = 0; d < 10; d++) if (luhnValid(payload + String(d))) return payload + String(d);
  throw new Error('no check digit works');
}

const IMEI = luhnComplete('35678910400921'); // 15 digits
const CARD = luhnComplete('411111111111111'); // 16 digits

test('report metrics accept 300 points per series and reject extra or malformed points', () => {
  const times = Array.from({ length: 300 }, (_, i) => 123456.789 + i);
  const metrics = {
    fps: { samples: times.map((t) => ({ t, v: 119.9 })) },
    temp: { samples: times.map((t) => ({ t, soc: 56.9, case: 41.5, bat: 39.7 })) },
    battery: { samples: times.map((t) => ({ t, ma: -1234, state: 'Discharging' })) },
  };
  const raw = JSON.stringify(metrics);
  expect(raw.length).toBeGreaterThan(32 * 1024);
  expect(parseMetrics(raw)).toEqual({ ok: true, value: metrics });
  metrics.fps.samples.push({ t: 200000, v: 120 });
  expect(parseMetrics(JSON.stringify(metrics)).ok).toBe(false);
  expect(parseMetrics('{"temp":{"samples":[{"t":1,"soc":"warm"}]}}').ok).toBe(false);
});

test('display labels and runtime telemetry use known device and engine values', () => {
  expect(phoneReportLabel({ device_name: 'OnePlus 15', device_slug: 'oneplus-15', device_model: 'PLK110' })).toBe('OnePlus 15');
  expect(phoneReportLabel({ device_model: 'SM-S938B (pa3q)' })).toBe('Galaxy S25 Ultra');
  expect(phoneReportLabel({ device_model: 'SM_S948B' })).toBe('Galaxy S26 Ultra');
  expect(matchDeviceSlug('SM_S928B', [{ slug: 's24-ultra', model: 'SM-S928' }])).toBe('s24-ultra');
  expect(phoneReportLabel({ device_slug: 's24-ultra' })).toBe('Galaxy S24 Ultra');
  expect(phoneReportLabel({ device_model: 'unknown-model' })).toBe('unknown-model');
  expect(runtimeEngineLabel('ikernel')).toBe('iKernel + xnuhost');
  expect(runtimeEngineLabel('xnu')).toBe('Hosted XNU');
  expect(runtimeEngineLabel(null)).toBe('Engine unrecorded');
  for (const engine of ['xnu', 'gunyah', 'ikernel']) {
    expect(parseMetrics(JSON.stringify({ fps: { avg: 110 }, runtime_engine: engine })))
      .toEqual({ ok: true, value: { fps: { avg: 110 }, runtime_engine: engine } });
  }
  expect(parseMetrics('{"runtime_engine":"custom"}').ok).toBe(false);
});

describe('identifier scan', () => {
  test('a Luhn-valid 15/16-digit run is caught; a Luhn-invalid one is not', () => {
    expect(luhnValid(IMEI)).toBe(true);
    expect(luhnValid(CARD)).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(scanBundleText(`panel fps 60, boot ok, id ${IMEI} done`)).toContain('luhn-digit-run');
    expect(scanBundleText(`panel fps 60, boot ok, id ${CARD} done`)).toContain('luhn-digit-run');
    expect(scanBundleText(`panel fps 60, boot ok, id 4111111111111112 done`)).not.toContain('luhn-digit-run');
    // A longer digit run (a timestamp, a counter) is not a 15/16-digit run.
    expect(scanBundleText('t=17390000001234567890 x=1')).not.toContain('luhn-digit-run');
  });

  test('SerialNumber:-style key/value lines with long values are caught', () => {
    expect(scanBundleText('SerialNumber: FVGXA1B2C3D4E5')).toContain('serial-key-value');
    expect(scanBundleText('serial_number = ABCDEF1234567890')).toContain('serial-key-value');
    expect(scanBundleText('imei: 490154203237518')).toContain('serial-key-value');
    expect(scanBundleText('brightness: 0.5\nmode = auto')).not.toContain('serial-key-value');
  });

  test('40-hex words are caught', () => {
    expect(scanBundleText(`sha ${'a'.repeat(40)} end`)).toContain('hex40-word');
    expect(scanBundleText(`sha ${'a'.repeat(39)} end`)).not.toContain('hex40-word');
    expect(scanBundleText(`sha ${'g'.repeat(40)} end`)).not.toContain('hex40-word');
  });

  test('plain log text passes clean', () => {
    const text = 'xnuhost: boot 12.4s\nframe: 58 fps median\ntouch: 6/6 zones\nwifi: joins WPA2, 80 Mbit/s';
    expect(scanBundleText(text)).toEqual([]);
  });
});

/** Minimal deflated ZIP builder matching oneios-tool log bundle (PK\x03\x04 + deflate + CD + EOCD). */
function makeZip(entries: Array<{ name: string; text: string }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const raw = enc.encode(e.text);
    const packed = Bun.deflateSync(raw);
    const crc = Number(Bun.hash.crc32(raw)) >>> 0;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(14, crc, true);
    lv.setUint32(18, packed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    localParts.push(lh, packed);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, (3 << 8) | 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, packed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += lh.length + packed.length;
  }

  const cdSize = cdParts.reduce((n, p) => n + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe('bundle archive detection and zip scan', () => {
  test('detectBundleFormat recognizes zip and gzip magic bytes', () => {
    expect(detectBundleFormat(makeZip([{ name: 'summary.txt', text: 'ok' }]))).toBe('zip');
    expect(detectBundleFormat(Bun.gzipSync(new TextEncoder().encode('ok')))).toBe('gzip');
    expect(detectBundleFormat(new TextEncoder().encode('plain text'))).toBeNull();
  });

  test('scanBundleArchive extracts and scans deflated zip members', async () => {
    const clean = makeZip([
      { name: 'report.md', text: '### What works\nboot, touch\n' },
      { name: 'xnuhost-session.log', text: 'frame: 60 fps\nserial: [serial:1]\n' },
    ]);
    expect(extractZipEntries(clean).map((e) => e.name)).toEqual(['report.md', 'xnuhost-session.log']);
    expect(await scanBundleArchive(clean, 'zip')).toEqual([]);

    const dirty = makeZip([
      { name: 'summary.txt', text: 'ok\n' },
      { name: 'xnuhost-session.log', text: `modem imei ${IMEI} ok\n` },
    ]);
    expect(await scanBundleArchive(dirty, 'zip')).toContain('luhn-digit-run');

    await expect(scanBundleArchive(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]), 'zip')).rejects.toThrow();
  });

  test('scans identifiers beyond the old 128 MiB cutoff', async () => {
    const text = 'neutral line\n'.repeat(10_500_000) + `modem imei ${IMEI}\n`;
    const zip = makeZip([{ name: 'ioslog.log', text }]);
    expect(await scanBundleArchive(zip, 'zip')).toContain('luhn-digit-run');
  });

  test('refuses an archive which cannot be fully scanned', async () => {
    const zip = Bun.gzipSync(new Uint8Array(REPORT_SCAN_BYTES_MAX + 1).fill(0x78));
    await expect(scanBundleArchive(zip, 'gzip')).rejects.toBeInstanceOf(ReportScanLimitError);
  });

  test('matchDeviceSlug resolves model prefixes to tracked device slugs', () => {
    const catalog = [
      { slug: 's24-ultra', model: 'SM-S928' },
      { slug: 's25-ultra', model: 'SM-S938' },
      { slug: 's26', model: 'SM-S941/SM-S942/SC-51G' },
    ];
    expect(matchDeviceSlug('SM-S928B (e3q)', catalog)).toBe('s24-ultra');
    expect(matchDeviceSlug('SC-51G', catalog)).toBe('s26');
    expect(matchDeviceSlug('UnknownPhone 9000', catalog)).toBeNull();
  });
});

describe('field parsers', () => {
  test('settings: JSON array of strings, capped', () => {
    expect(parseSettings('["wifi.on=true"]')).toEqual({ ok: true, value: ['wifi.on=true'] });
    expect(parseSettings('')).toEqual({ ok: true, value: [] });
    expect(parseSettings('[]').ok).toBe(true);
    expect(parseSettings('{bad').ok).toBe(false);
    expect(parseSettings('{"a":1}').ok).toBe(false);
    expect(parseSettings(JSON.stringify(Array.from({ length: 65 }, (_, i) => `s${i}`))).ok).toBe(false);
    expect(parseSettings(JSON.stringify(['x'.repeat(121)]))).toMatchObject({ ok: false, error: 'settings line too long' });
  });

  test('redactions: JSON object of non-negative integer counts, capped', () => {
    expect(parseRedactions('{"serial": 12}')).toEqual({ ok: true, value: { serial: 12 } });
    expect(parseRedactions('{"serial": -1}').ok).toBe(false);
    expect(parseRedactions('{"serial": 1.5}').ok).toBe(false);
    expect(parseRedactions('[1]').ok).toBe(false);
    expect(parseRedactions(JSON.stringify(Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`t${i}`, 1])))).ok).toBe(false);
  });
});

describe('issue-state sync mapping', () => {
  test('closed + completed -> completed; closed otherwise -> closed; open -> open; junk -> unknown', () => {
    expect(mapIssueState('open', null)).toBe('open');
    expect(mapIssueState('closed', 'completed')).toBe('completed');
    expect(mapIssueState('closed', 'not_planned')).toBe('closed');
    expect(mapIssueState('closed', null)).toBe('closed');
    expect(mapIssueState('whatever', null)).toBe('unknown');
    expect(mapIssueState(null, null)).toBe('unknown');
  });
});

describe('report scope', () => {
  test('report:write covers only POST /api/reports; reads stay public/read', () => {
    expect(scopeFor('POST', '/api/reports')).toBe('report:write');
    expect(scopeFor('GET', '/api/reports')).toBe('read');
    expect(scopeFor('GET', '/api/reports/12')).toBe('read');
    expect(scopeFor('GET', '/api/reports/12/bundle')).toBe('read');
    expect(scopeAllows(['report:write'], 'report:write')).toBe(true);
    expect(scopeAllows(['report:write'], 'media:write')).toBe(false);
    expect(scopeAllows(['read'], 'report:write')).toBe(false);
    expect(scopeFor('POST', '/api/reportsx')).toBe('all');
  });

  test('POST /api/reports lands in the write rate-limit bucket', () => {
    expect(bucketFor('POST', '/api/reports')).toBe('write');
    expect(bucketFor('GET', '/api/reports')).toBe('read');
  });
});

/* ------------------------------------------------------------------ */
/* Tracker: auth, scopes, caps, refusals, the private bundle           */
/* ------------------------------------------------------------------ */

function adminCreds(): { email: string; password: string } {
  let email = process.env.ADMIN_EMAIL || '';
  let password = process.env.ADMIN_PASSWORD || '';
  const file = path.join(import.meta.dir, '..', '..', '.dev.vars');
  if ((!email || !password) && existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (!m) continue;
      const v = m[2].replace(/^["']|["']$/g, '');
      if (m[1] === 'ADMIN_EMAIL' && !email) email = v;
      if (m[1] === 'ADMIN_PASSWORD' && !password) password = v;
    }
  }
  if (!email || !password) throw new Error('ADMIN_EMAIL/ADMIN_PASSWORD not set (env or .dev.vars)');
  return { email, password };
}

type Res = { status: number; body: any; headers: Headers; bytes?: Uint8Array };
interface Who {
  cookie?: string;
  token?: string;
}

/** A random client IP per call, so a run does not use up the per-IP rate
 * limits; locally the Worker reads CF-Connecting-IP as sent. Tests that
 * exercise a per-IP limit pass their own fixed header instead. */
function ipHeaders(): Record<string, string> {
  const b = () => Math.floor(Math.random() * 256);
  return { 'cf-connecting-ip': `198.18.${b()}.${b()}` };
}

async function call(
  method: string,
  p: string,
  opts: { who?: Who; body?: unknown; form?: FormData; headers?: Record<string, string>; binary?: boolean } = {},
): Promise<Res> {
  const headers: Record<string, string> = { ...ipHeaders(), ...(opts.headers || {}) };
  if (opts.body !== undefined && !opts.form) headers['content-type'] = 'application/json';
  if (opts.who?.cookie) headers.cookie = opts.who.cookie;
  if (opts.who?.token) headers.authorization = `Bearer ${opts.who.token}`;
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers,
    body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    redirect: 'manual',
  });
  if (opts.binary) {
    const bytes = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, body: null, headers: r.headers, bytes };
  }
  const text = await r.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: r.status, body, headers: r.headers };
}

function gzip(text: string): Uint8Array {
  return Bun.gzipSync(new TextEncoder().encode(text));
}

function reportForm(opts: { broken?: string; bundle?: string; device?: string; settings?: string; redactions?: string } = {}): FormData {
  const form = new FormData();
  form.append('works', 'boot, touch, display');
  form.append('broken', opts.broken ?? 'Wi-Fi never associates');
  form.append('changed', 'nothing recent');
  form.append('app_version', `1.4-test`);
  form.append('runtime_version', 'iOS 27.0.1');
  form.append('device_model', 'SM-S928');
  if (opts.device) form.append('device_slug', opts.device);
  if (opts.settings) form.append('settings', opts.settings);
  if (opts.redactions) form.append('redactions', opts.redactions);
  form.append('file', new Blob([gzip(opts.bundle ?? 'clean log line\nanother clean line\n')], { type: 'application/gzip' }), 'bundle.gz');
  return form;
}

let admin: Who;
let user: Who;
let reportId: number | null = null;

async function cleanup(): Promise<void> {
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(new URL(BASE).hostname)) return;
  const wrangler = path.join(import.meta.dir, '..', '..', 'node_modules', '.bin', 'wrangler');
  const r = Bun.spawnSync(
    [wrangler, 'd1', 'execute', 'oneios-tracker', '--local', '--json', '--command',
      `DELETE FROM reports WHERE app_version LIKE '%-test' OR device_model = 'SM-S928-test'`],
    { cwd: path.join(import.meta.dir, '..', '..'), stdout: 'pipe', stderr: 'pipe' },
  );
  if (r.exitCode !== 0) console.warn('reports cleanup failed:', r.stderr.toString().slice(0, 300));
  const c = Bun.spawnSync(
    [wrangler, 'd1', 'execute', 'oneios-tracker', '--local', '--json', '--command',
      `DELETE FROM changelog WHERE who = 't-report-${RUN}' OR summary LIKE '%${RUN}%'`],
    { cwd: path.join(import.meta.dir, '..', '..'), stdout: 'pipe', stderr: 'pipe' },
  );
  if (c.exitCode !== 0) console.warn('changelog cleanup failed:', c.stderr.toString().slice(0, 300));
}

afterAll(async () => {
  if (reportId != null && admin.cookie) {
    // The bundle and the row have no DELETE endpoint (reports are kept); the
    // local-D1 cleanup below removes the rows this run made.
  }
  await cleanup();
});

describe('app reports (tracker)', () => {
  test('setup: an admin session and a plain user with two keys', async () => {
    const { email, password } = adminCreds();
    const r = await call('POST', '/api/auth/login', { body: { email, password } });
    expect(r.status).toBe(200);
    admin = { cookie: `iosonand_session=${(r.headers.get('set-cookie') || '').match(/iosonand_session=([^;]+)/)![1]}` };

    const email2 = `t-report-${RUN}@example.test`;
    const s = await call('POST', '/api/auth/signup', { body: { email: email2, password: PASSWORD, display_name: `t-report-${RUN}` } });
    expect(s.status).toBe(201);
    const setCookie = s.headers.get('set-cookie') || '';
    const session = { cookie: `iosonand_session=${setCookie.match(/iosonand_session=([^;]+)/)![1]}` };
    // Both keys come from the session: a scoped key cannot mint keys (needs all).
    const key = await call('POST', '/api/tokens', { who: session, body: { name: 'reporter', scopes: ['report:write'] } });
    expect(key.status).toBe(201);
    const plain = await call('POST', '/api/tokens', { who: session, body: { name: 'plain', scopes: ['read'] } });
    expect(plain.status).toBe(201);
    // Bearer-only from here: the tests exercise the token scope path.
    user = { token: key.body.token };
    (user as any).plainToken = plain.body.token;
  });

  test('anonymous POST is 401', async () => {
    const r = await call('POST', '/api/reports', { form: reportForm() });
    expect(r.status).toBe(401);
  });

  test('a key without report:write is 403 token scope', async () => {
    const r = await call('POST', '/api/reports', { who: { token: (user as any).plainToken }, form: reportForm() });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('token scope');
    expect(r.body.hint).toContain('report:write');
  });

  test('a too-long field is 400; a bad device_slug is 404; non-gzip is 415', async () => {
    const long = await call('POST', '/api/reports', { who: user, form: reportForm({ broken: 'x'.repeat(2001) }) });
    expect(long.status).toBe(400);
    const badDevice = await call('POST', '/api/reports', { who: user, form: reportForm({ device: 'not-a-tracked-phone' }) });
    expect(badDevice.status).toBe(404);
    expect(badDevice.body.error).toBe('unknown device');
    const badSettings = await call('POST', '/api/reports', { who: user, form: reportForm({ settings: '{bad' }) });
    expect(badSettings.status).toBe(400);
    const badRedactions = await call('POST', '/api/reports', { who: user, form: reportForm({ redactions: '{"serial": -1}' }) });
    expect(badRedactions.status).toBe(400);
    const noFile = await call('POST', '/api/reports', { who: user, body: {} });
    expect([400, 415]).toContain(noFile.status);

    const form = reportForm();
    form.set('file', new Blob([new TextEncoder().encode('not gzip at all')], { type: 'application/octet-stream' }), 'bundle.gz');
    const notGzip = await call('POST', '/api/reports', { who: user, form });
    expect(notGzip.status).toBe(415);
  });

  test('unsupported GPUs are terminal 422s for JSON, multipart and raw ZIP, without a report row', async () => {
    const version = `gpu-${RUN}-test`;
    const refused = (status: number, body: any) => {
      expect(status).toBe(422);
      expect(body.code).toBe('unsupported_gpu');
      expect(body.error).toMatch(/no new report/i);
      expect(body.error).toContain('OneiOS #549');
      expect(body.hint).toContain('https://github.com/akshaynexus/OneiOS/issues/549');
      expect(body.report).toBeUndefined();
    };
    for (const payload of [
      { device_model: 'SM-A346E · Android 16 (36)', broken: 'Could not boot' },
      { device_slug: 'gta9', broken: 'Could not boot' },
      { broken: 'ONEIOS_GPU_UNSUPPORTED' },
      { broken: 'Could not boot', profile_info: { codename: 'a26x' } },
      { broken: 'No display', settings: ['auto-gpu-probe=mali-proprietary', 'auto-vulkan=1.1.0,level=1'] },
    ]) {
      const result = await call('POST', '/api/reports', { who: user, body: { app_version: version, ...payload } });
      refused(result.status, result.body);
    }

    const form = reportForm({ bundle: 'preflight: ONEIOS_GPU_UNSUPPORTED\n' });
    form.set('app_version', version);
    const multipart = await call('POST', '/api/reports', { who: user, form });
    refused(multipart.status, multipart.body);

    const late = reportForm();
    late.set('app_version', version);
    late.delete('device_model');
    late.append('device_model', 'SM-X115');
    const afterFile = await call('POST', '/api/reports', { who: user, form: late });
    refused(afterFile.status, afterFile.body);

    const zip = makeZip([{
      name: 'xnuhost-session.log',
      text: "metal2vulkan-runtime refused it (Mali-G57 MC2: the device is below the runtime's fl",
    }]);
    const raw = await fetch(`${BASE}/api/reports`, {
      method: 'POST',
      headers: {
        ...ipHeaders(),
        authorization: `Bearer ${user.token}`,
        'content-type': 'application/zip',
        'content-length': String(zip.length),
        'x-oneios-report': Buffer.from(JSON.stringify({ app_version: version })).toString('base64'),
      },
      body: zip as unknown as BodyInit,
    });
    refused(raw.status, await raw.json());

    const list = await call('GET', `/api/reports?q=${version}`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(0);
  });

  test('a bundle with a surviving Luhn-valid identifier is 422 with the category', async () => {
    const luhn = await call('POST', '/api/reports', { who: user, form: reportForm({ bundle: `imei check ${IMEI} ok\n` }) });
    expect(luhn.status).toBe(422);
    expect(luhn.body.code).toBeUndefined();
    expect(luhn.body.error).toContain('identifier');
    expect(JSON.stringify(luhn.body)).toContain('luhn-digit-run');
    // The value itself is never echoed.
    expect(JSON.stringify(luhn.body)).not.toContain(IMEI);
  });

  test('a clean report is stored; the issue is pending without the server token (202)', async () => {
    const r = await call('POST', '/api/reports', { who: user, form: reportForm({ redactions: '{"serial": 12}' }) });
    expect([201, 202]).toContain(r.status);
    expect(r.body.report.id).toBeGreaterThan(0);
    expect(r.body.report.broken_excerpt).toContain('Wi-Fi never');
    expect(r.body.report.redactions).toEqual({ serial: 12 });
    reportId = r.body.report.id as number;
    if (r.status === 202) {
      expect(r.body.warning).toBeTruthy();
      expect(r.body.report.issue_state).toBe('unknown');
    }
  });

  test('the list and the single report are public and carry no bundle', async () => {
    const list = await call('GET', '/api/reports');
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.reports)).toBe(true);
    const row = list.body.reports.find((x: any) => x.id === reportId);
    expect(row).toBeTruthy();
    expect(row.issue_state).toBeDefined();
    expect(JSON.stringify(row)).not.toContain('reports/'); // no bundle key leaks

    const one = await call('GET', `/api/reports/${reportId}`);
    expect(one.status).toBe(200);
    expect(one.body.report.broken).toContain('Wi-Fi never');
    expect(one.body.report.works).toContain('boot');
    expect(JSON.stringify(one.body)).not.toContain('bundle_key');

    const missing = await call('GET', '/api/reports/999999999');
    expect(missing.status).toBe(404);
  });

  test('the bundle is admin-only: anonymous 401, a plain key 403, an admin 200 with the sha256', async () => {
    const anon = await call('GET', `/api/reports/${reportId}/bundle`);
    expect(anon.status).toBe(401);

    const plain = await call('GET', `/api/reports/${reportId}/bundle`, { who: { token: (user as any).plainToken } });
    expect(plain.status).toBe(403);
    expect(plain.body.error).toBe('admin required');

    // Even the reporter's own report:write key cannot download it.
    const own = await call('GET', `/api/reports/${reportId}/bundle`, { who: user });
    expect(own.status).toBe(403);

    const ok = await call('GET', `/api/reports/${reportId}/bundle`, { who: admin, binary: true });
    expect(ok.status).toBe(200);
    expect(ok.bytes![0]).toBe(0x1f);
    expect(ok.bytes![1]).toBe(0x8b);
    expect(ok.headers.get('x-bundle-sha256')).toMatch(/^[0-9a-f]{64}$/);
    expect(ok.headers.get('content-type')).toContain('gzip');
    // The public media route never serves report bundles.
    const viaMedia = await call('GET', `/media/reports/${reportId}.gz`);
    expect(viaMedia.status).toBe(404);
  });

  test('a clean zip bundle (oneios-tool log bundle format) is stored and downloads as application/zip', async () => {
    const form = reportForm({ redactions: '{"serial": 4, "imei": 1}' });
    const zipBytes = makeZip([
      { name: 'report.md', text: '### What works\nboot, touch\n' },
      { name: 'xnuhost-session.log', text: 'frame: 120 fps\n[imei:1]\n' },
    ]);
    form.set('file', new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' }), 'oneios-bug-report.zip');
    const r = await call('POST', '/api/reports', { who: user, form });
    expect([201, 202]).toContain(r.status);
    expect(r.body.report.has_bundle).toBe(true);
    expect(r.body.report.redactions).toEqual({ serial: 4, imei: 1 });
    const zipReportId = r.body.report.id as number;

    const dl = await call('GET', `/api/reports/${zipReportId}/bundle`, { who: admin, binary: true });
    expect(dl.status).toBe(200);
    expect(dl.bytes![0]).toBe(0x50);
    expect(dl.bytes![1]).toBe(0x4b);
    expect(dl.headers.get('content-type')).toContain('zip');
    expect(dl.headers.get('content-disposition')).toContain(`report-${zipReportId}.zip`);
    expect(dl.headers.get('x-bundle-sha256')).toMatch(/^[0-9a-f]{64}$/);
  });

  test('a raw ZIP uses metadata headers and keeps the exact compressed bytes', async () => {
    const bytes = makeZip([{ name: 'ioslog.log', text: 'first line\nlast line\n' }]);
    const meta = Buffer.from(JSON.stringify({ app_version: 'lossless-test', works: 'boot' })).toString('base64');
    const r = await fetch(`${BASE}/api/reports`, {
      method: 'POST',
      headers: {
        ...ipHeaders(),
        authorization: `Bearer ${user.token}`,
        'content-type': 'application/zip',
        'content-length': String(bytes.length),
        'x-oneios-report': meta,
      },
      body: bytes as unknown as BodyInit,
    });
    expect([201, 202]).toContain(r.status);
    const { report } = await r.json() as { report: { id: number; has_bundle: boolean } };
    expect(report.has_bundle).toBe(true);
    const dl = await call('GET', `/api/reports/${report.id}/bundle`, { who: admin, binary: true });
    expect(dl.status).toBe(200);
    expect(dl.bytes).toEqual(bytes);
  });

  test('a zip bundle with a surviving IMEI is 422 and never echoes the value', async () => {
    const form = reportForm();
    const dirtyZip = makeZip([{ name: 'xnuhost-session.log', text: `leaked ${IMEI}\n` }]);
    form.set('file', new Blob([dirtyZip as unknown as BlobPart], { type: 'application/zip' }), 'dirty.zip');
    const r = await call('POST', '/api/reports', { who: user, form });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain('luhn-digit-run');
    expect(JSON.stringify(r.body)).not.toContain(IMEI);
  });

  test('text-only JSON report (no bundle) stores with has_bundle=false and auto-matches device_slug', async () => {
    const empty = await call('POST', '/api/reports', { who: user, body: { app_version: '1.4-test' } });
    expect(empty.status).toBe(400);

    const r = await call('POST', '/api/reports', {
      who: user,
      body: {
        works: 'boot, display',
        broken: 'Audio stutters on wake',
        app_version: '1.4-test',
        runtime_version: '0.1.72',
        device_model: 'SM-S928B (e3q)',
        settings: ['display-hz=120'],
      },
    });
    expect([201, 202]).toContain(r.status);
    expect(r.body.report.has_bundle).toBe(false);
    expect(r.body.report.device_slug).toBe('s24-ultra');

    const dl = await call('GET', `/api/reports/${r.body.report.id}/bundle`, { who: admin });
    expect(dl.status).toBe(404);
  });

  test('the fourth report from one IP within the hour is 429', async () => {
    const ip = { 'cf-connecting-ip': `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}` };
    // This run may have used the quota already (the tests above came from
    // other random IPs); send until the limit is hit, at most 4 times.
    let last = 0;
    for (let i = 0; i < 4; i++) {
      last = (await call('POST', '/api/reports', { who: user, form: reportForm({ bundle: `ip limit probe ${i}\n` }), headers: ip })).status;
      if (last === 429) break;
    }
    expect(last).toBe(429);
    const r = await call('POST', '/api/reports', { who: user, form: reportForm({ bundle: 'still limited\n' }), headers: ip });
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBeTruthy();
  });
});
