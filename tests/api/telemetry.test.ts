// tests/api/telemetry.test.ts — opt-in session performance telemetry.
//
// Pure parts: the report:write scope covers POST /api/telemetry; reads are
// public. Tracker parts (TRACKER_URL, default http://127.0.0.1:3001; admin pair
// from ADMIN_EMAIL/ADMIN_PASSWORD or .dev.vars): 401 anonymous, 403 a key
// without report:write, 400 without metrics or without an attestation, 403 a
// wrong proof, 201 an attested session (the PoW solved here exactly as
// `oneios-tool serve report-attest` does), 200 duplicate on a re-send, 409 a
// reused challenge, and the public list / per-runtime summary without the
// admin-only samples and settings; GET /api/telemetry/stats (public counts
// and averages, never a fingerprint, failed line or setting; admins also get
// top_failed; days and device filters; the downloads block present even when
// GitHub is unreachable) and the GET /api/reports filters. Rows this run made
// are removed from the local D1 afterwards.

import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { scopeAllows, scopeFor } from '../../src/lib/scopes';
import { bucketFor } from '../../src/lib/ratebuckets';
import { isPublicTelemetryClient, publicClientMetrics, PUBLIC_TELEMETRY_CLIENT } from '../../src/lib/public-telemetry';

const BASE = (process.env.TRACKER_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = `pw-${RUN}-correct-horse`;

describe('telemetry scope', () => {
  test('the public app label identifies one method and path, not an account scope', () => {
    const make = (method: string, route: string, token = PUBLIC_TELEMETRY_CLIENT) =>
      new Request(`https://tracker.test${route}`, { method, headers: { authorization: `Bearer ${token}` } });
    expect(isPublicTelemetryClient(make('POST', '/api/telemetry'))).toBe(true);
    for (const [method, route] of [
      ['GET', '/api/telemetry'], ['POST', '/api/reports'],
      ['GET', '/api/reports/challenge'], ['GET', '/api/reports/3/bundle'],
      ['POST', '/api/telemetry/'], ['POST', '/api/tokens'],
    ]) expect(isPublicTelemetryClient(make(method, route))).toBe(false);
    expect(isPublicTelemetryClient(make('POST', '/api/telemetry', 'unknown'))).toBe(false);
  });

  test('the public ingest payload excludes free text, samples, config and invalid readings', () => {
    expect(publicClientMetrics({
      duration_s: 5,
      fps: { avg: 42, min: 'device name', max: 20000, samples: [{ v: 32 }] },
      temp: { soc_max_c: 50, case_max_c: -400, peak_level: 'unused' },
      worked: ['arbitrary-text'], failed: [{ detail: 'arbitrary-text' }], config: ['untrusted'],
    })).toEqual({ duration_s: 5, fps: { avg: 42 }, temp: { soc_max_c: 50 } });
  });

  test('report:write covers POST /api/telemetry; reads are public', () => {
    expect(scopeFor('POST', '/api/telemetry')).toBe('report:write');
    expect(scopeFor('GET', '/api/telemetry')).toBe('read');
    expect(scopeFor('GET', '/api/telemetry/stats')).toBe('read');
    expect(scopeFor('POST', '/api/telemetryx')).toBe('all');
    expect(scopeAllows(['report:write'], scopeFor('POST', '/api/telemetry'))).toBe(true);
    expect(scopeAllows(['media:write'], scopeFor('POST', '/api/telemetry'))).toBe(false);
    expect(bucketFor('POST', '/api/telemetry')).toBe('write');
  });
});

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

type Res = { status: number; body: any; headers: Headers };
interface Who {
  cookie?: string;
  token?: string;
}

async function call(method: string, p: string, opts: { who?: Who; body?: unknown; raw?: string; headers?: Record<string, string> } = {}): Promise<Res> {
  const b = () => Math.floor(Math.random() * 256);
  const headers: Record<string, string> = { 'cf-connecting-ip': `198.18.${b()}.${b()}`, ...(opts.headers || {}) };
  if (opts.body !== undefined || opts.raw !== undefined) headers['content-type'] = 'application/json';
  if (opts.who?.cookie) headers.cookie = opts.who.cookie;
  if (opts.who?.token) headers.authorization = `Bearer ${opts.who.token}`;
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers,
    body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    redirect: 'manual',
  });
  const text = await r.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: r.status, body, headers: r.headers };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function leadingZeroBits(hex: string): number {
  let n = 0;
  for (const ch of hex) {
    const v = parseInt(ch, 16);
    if (v === 0) {
      n += 4;
      continue;
    }
    return n + Math.clz32(v) - 28;
  }
  return n;
}

/** The PoW exactly as oneios-log's attest::solve_pow: sha256("oneios-report-v1:nonce:fp:bundleSha:metricsSha:counter"). */
function solve(ch: { nonce: string; difficulty: number; expires_at: string; sig: string }, fp: string, metricsSha: string, wrong = false) {
  for (let counter = 0; ; counter++) {
    const ok = leadingZeroBits(sha256(`oneios-report-v1:${ch.nonce}:${fp}::${metricsSha}:${counter}`)) >= ch.difficulty;
    if (ok !== wrong) return { ...ch, device_fp: fp, counter };
  }
}

const FP = sha256(`device-${RUN}`).slice(0, 32);
const METRICS = JSON.stringify({
  duration_s: 600,
  fps: { avg: 58.4, min: 41, max: 60, samples: [{ t: 1, v: 58 }] },
  temp: { soc_avg_c: 41.2, soc_max_c: 47.5, battery_max_c: 36.1, peak_level: 'moderate', samples: [{ t: 1, soc: 47.5 }] },
  battery: { discharge_avg_ma: 820, discharge_peak_ma: 1400, samples: [] },
  faults: { panics: 0, kernel_faults: 1, host_faults: 0, jetsam: 2, crashes: 0, exit_reason: null, first_panic: null },
  worked: ['display', 'touch'],
  failed: [{ part: 'wifi', detail: 'assoc failed' }],
  config: ['gpu=metal2vulkan-rt'],
});

let user: Who;
let plain: Who;
let admin: Who;

afterAll(() => {
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(new URL(BASE).hostname)) return;
  const wrangler = path.join(import.meta.dir, '..', '..', 'node_modules', '.bin', 'wrangler');
  const r = Bun.spawnSync(
    [wrangler, 'd1', 'execute', 'oneios-tracker', '--local', '--json', '--command', `DELETE FROM telemetry WHERE device_fp = '${FP}' OR app_version LIKE '%-test'`],
    { cwd: path.join(import.meta.dir, '..', '..'), stdout: 'pipe', stderr: 'pipe' },
  );
  if (r.exitCode !== 0) console.warn('telemetry cleanup failed:', r.stderr.toString().slice(0, 300));
});

describe('session telemetry (tracker)', () => {
  test('setup: an admin session and a user with a report:write key and a read key', async () => {
    const { email, password } = adminCreds();
    const a = await call('POST', '/api/auth/login', { body: { email, password } });
    expect(a.status).toBe(200);
    admin = { cookie: `iosonand_session=${(a.headers.get('set-cookie') || '').match(/iosonand_session=([^;]+)/)![1]}` };
    const s = await call('POST', '/api/auth/signup', { body: { email: `t-telem-${RUN}@example.test`, password: PASSWORD, display_name: `t-telem-${RUN}` } });
    expect(s.status).toBe(201);
    const session = { cookie: `iosonand_session=${(s.headers.get('set-cookie') || '').match(/iosonand_session=([^;]+)/)![1]}` };
    const key = await call('POST', '/api/tokens', { who: session, body: { name: 'app', scopes: ['report:write'] } });
    expect(key.status).toBe(201);
    const readKey = await call('POST', '/api/tokens', { who: session, body: { name: 'plain', scopes: ['read'] } });
    expect(readKey.status).toBe(201);
    user = { token: key.body.token };
    plain = { token: readKey.body.token };
  });

  test('anonymous is 401; a key without report:write is 403', async () => {
    expect((await call('POST', '/api/telemetry', { body: { metrics: METRICS } })).status).toBe(401);
    const r = await call('POST', '/api/telemetry', { who: plain, body: { metrics: METRICS } });
    expect(r.status).toBe(403);
    expect(r.body.hint).toContain('report:write');
  });

  test('public telemetry needs its own challenge and cannot grant report or bundle access', async () => {
    const who = { token: PUBLIC_TELEMETRY_CLIENT };
    const publicChallenge = await call('GET', '/api/telemetry/challenge');
    expect(publicChallenge.status).toBe(200);
    expect(publicChallenge.headers.get('cache-control')).toBe('no-store');
    const proof = solve(publicChallenge.body, FP, sha256(METRICS));

    expect((await call('POST', '/api/reports', { who, body: { broken: 'example' } })).status).toBe(401);
    expect((await call('GET', '/api/reports/challenge', { who })).status).toBe(401);
    expect((await call('GET', '/api/reports/1/bundle', { who })).status).toBe(401);
    const legacy = await call('POST', '/api/telemetry', { who: user, body: { metrics: METRICS, attestation: proof } });
    expect(legacy.status).toBe(403);
    expect(legacy.body.error).toBe('invalid challenge signature');

    const missing = await call('POST', '/api/telemetry', { who, body: { metrics: METRICS } });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe('attestation required');

    const runtime_version = 'v0.1.80-public';
    const isolated = JSON.stringify({ ...JSON.parse(METRICS), duration_s: 610 });
    const body = {
      metrics: isolated, attestation: solve(publicChallenge.body, FP, sha256(isolated)), runtime_version,
      device_model: 'SM-S928B', settings: ['do-not-store'],
    };
    const sent = await call('POST', '/api/telemetry', { who, body });
    expect(sent.status).toBe(201);
    expect(sent.body.session.metrics.fps.avg).toBe(58.4);
    const adminList = await call('GET', '/api/telemetry?limit=100', { who: admin });
    const saved = adminList.body.sessions.find((row: any) => row.id === sent.body.session.id);
    expect(saved.settings).toEqual([]);
    expect(saved.metrics.fps.samples).toBeUndefined();
    expect(saved.metrics.failed).toBeUndefined();
    expect(saved.metrics.config).toBeUndefined();
  });

  test('no metrics, empty metrics or no attestation is 400', async () => {
    expect((await call('POST', '/api/telemetry', { who: user, body: {} })).status).toBe(400);
    expect((await call('POST', '/api/telemetry', { who: user, body: { metrics: '{}' } })).status).toBe(400);
    const r = await call('POST', '/api/telemetry', { who: user, body: { metrics: METRICS } });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('attestation required');
  });

  test('a wrong proof is 403', async () => {
    const ch = (await call('GET', '/api/reports/challenge', { who: user })).body;
    const att = solve(ch, FP, sha256(METRICS), true);
    const r = await call('POST', '/api/telemetry', { who: user, body: { metrics: METRICS, attestation: att } });
    expect(r.status).toBe(403);
  });

  test('an attested session is 201; the same session again is 200 duplicate; a used challenge is 409', async () => {
    const ch = (await call('GET', '/api/reports/challenge', { who: user })).body;
    const att = solve(ch, FP, sha256(METRICS));
    const body = {
      metrics: METRICS,
      attestation: att,
      app_version: '0.9-test',
      runtime_version: 'v0.1.80-test',
      device_model: 'SM-S928B',
      settings: ['gpu=metal2vulkan-rt'],
    };
    const r = await call('POST', '/api/telemetry', { who: user, body });
    expect(r.status).toBe(201);
    expect(r.body.session.id).toBeGreaterThan(0);
    expect(r.body.session.metrics.fps.avg).toBe(58.4);
    // The reporter is not an admin: no samples, failed lines, config or settings.
    expect(r.body.session.metrics.fps.samples).toBeUndefined();
    expect(r.body.session.metrics.failed).toBeUndefined();
    expect(r.body.session.settings).toBeUndefined();

    const again = await call('POST', '/api/telemetry', { who: user, body });
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.session.id).toBe(r.body.session.id);

    const other = JSON.stringify({ ...JSON.parse(METRICS), duration_s: 601 });
    const reuse = await call('POST', '/api/telemetry', { who: user, body: { ...body, metrics: other, attestation: solve(ch, FP, sha256(other)) } });
    expect(reuse.status).toBe(409);
  });

  test('the list and summary are public; admins also get the samples and settings', async () => {
    const pub = await call('GET', '/api/telemetry?limit=100');
    expect(pub.status).toBe(200);
    const mine = pub.body.sessions.find((s: any) => s.runtime_version === 'v0.1.80-test');
    expect(mine).toBeTruthy();
    expect(mine.metrics.fps.samples).toBeUndefined();
    const group = pub.body.summary.find((g: any) => g.runtime_version === 'v0.1.80-test');
    expect(group.sessions).toBeGreaterThanOrEqual(1);
    expect(group.fps_avg).toBe(58.4);
    expect(group.kernel_faults).toBeGreaterThanOrEqual(1);

    const adm = await call('GET', '/api/telemetry?limit=100', { who: admin });
    const full = adm.body.sessions.find((s: any) => s.runtime_version === 'v0.1.80-test');
    expect(full.metrics.fps.samples.length).toBe(1);
    expect(full.settings).toEqual(['gpu=metal2vulkan-rt']);
  });

  test('stats: public counts and averages only; admins also get top_failed', async () => {
    const pub = await call('GET', '/api/telemetry/stats');
    expect(pub.status).toBe(200);
    const st = pub.body.stats;
    expect(st.days).toBe(30);
    expect(st.daily.length).toBe(30);
    expect(st.totals.installs).toBeGreaterThanOrEqual(1);
    expect(st.totals.sessions).toBeGreaterThanOrEqual(1);
    const rt = st.runtimes.find((r: any) => r.runtime_version === 'v0.1.80-test');
    expect(rt.devices).toBeGreaterThanOrEqual(1);
    expect(rt.sessions).toBeGreaterThanOrEqual(1);
    expect(rt.fps_avg).toBe(58.4);
    // This runtime has only one opted-in install, even though it reported temperatures.
    expect(rt.thermal_peaks).toEqual({ soc: null, case: null, battery: null });
    expect(st.apps.find((a: any) => a.app_version === '0.9-test').devices).toBeGreaterThanOrEqual(1);
    const phone = st.phones.find((p: any) => p.sessions >= 1 && (p.device_slug === 's24-ultra' || p.device_model === 'SM-S928B'));
    expect(phone).toBeTruthy();
    expect(phone.installs).toBeGreaterThanOrEqual(1);
    expect(phone.kernel_faults).toBeGreaterThanOrEqual(1);
    expect(phone.jetsam).toBeGreaterThanOrEqual(2);
    const today = st.daily[st.daily.length - 1];
    expect(today.sessions + st.daily[st.daily.length - 2].sessions).toBeGreaterThanOrEqual(1);
    // The downloads block is always there: counts, or an empty list with a note when GitHub is unreachable.
    expect(Array.isArray(st.downloads.releases)).toBe(true);
    expect(typeof st.downloads.total).toBe('number');
    if (!st.downloads.releases.length) expect(typeof st.downloads.note).toBe('string');
    // Never a fingerprint, a failed line, a setting or an admin field in public.
    expect(st.top_failed).toBeUndefined();
    const text = JSON.stringify(pub.body);
    expect(text).not.toContain(FP);
    expect(text).not.toContain('assoc failed');
    expect(text).not.toContain('gpu=metal2vulkan-rt');
    expect(text).not.toContain('device_fp');
    expect(text).not.toContain('ip_hash');

    const adm = await call('GET', '/api/telemetry/stats', { who: admin });
    expect(adm.status).toBe(200);
    const wifi = adm.body.stats.top_failed.find((x: any) => x.part === 'wifi');
    expect(wifi.count).toBeGreaterThanOrEqual(1);
    expect(wifi.devices).toBeGreaterThanOrEqual(1);
    expect(wifi.phones).toContain(phone.key);
    expect(JSON.stringify(adm.body)).not.toContain(FP);
  });

  test('stats: days and device filters', async () => {
    const week = await call('GET', '/api/telemetry/stats?days=7');
    expect(week.body.stats.days).toBe(7);
    expect(week.body.stats.daily.length).toBe(7);
    expect((await call('GET', '/api/telemetry/stats?days=12')).body.stats.days).toBe(30);
    const all = (await call('GET', '/api/telemetry/stats')).body.stats;
    const key = all.phones.find((p: any) => p.sessions >= 1).key;
    const one = await call('GET', `/api/telemetry/stats?device=${encodeURIComponent(key)}`);
    expect(one.status).toBe(200);
    expect(one.body.stats.device).toBe(key);
    expect(one.body.stats.phones.map((p: any) => p.key)).toEqual([key]);
    const none = await call('GET', '/api/telemetry/stats?device=no-such-phone-' + RUN);
    expect(none.body.stats.totals.sessions).toBe(0);
    expect(none.body.stats.phones).toEqual([]);
  });

  test('report list filters: state, q, bundle, attested, sort; bad values are 400', async () => {
    for (const q of ['state=open', 'state=fixed', 'state=open,completed', 'bundle=1', 'attested=0', 'sort=fps', 'sort=faults', 'sort=oldest', 'q=%25_x', 'device=s24-ultra']) {
      const r = await call('GET', `/api/reports?${q}&limit=5`);
      expect(r.status).toBe(200);
      expect(Array.isArray(r.body.reports)).toBe(true);
    }
    const fixed = await call('GET', '/api/reports?state=completed&limit=50');
    for (const r of fixed.body.reports) expect(r.issue_state).toBe('completed');
    const bundled = await call('GET', '/api/reports?bundle=0&limit=50');
    for (const r of bundled.body.reports) expect(r.has_bundle).toBe(false);
    expect((await call('GET', '/api/reports?state=bogus')).status).toBe(400);
    expect((await call('GET', '/api/reports?sort=bogus')).status).toBe(400);
    expect((await call('GET', '/api/reports?bundle=yes')).status).toBe(400);
  });
});
