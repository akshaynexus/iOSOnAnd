// Exercise the real handlers offline. Only D1, R2, route registration and
// GitHub are fixtures. No live tracker, real credentials or phone logs.
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, beforeEach, expect, mock, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { makeZip } from './reportZip';

const db = new Database(':memory:');
const files = new Map<string, Uint8Array>();
const issues: any[] = [];
const env = {
  DB: { prepare: (sql: string) => ({ bind: (...args: any[]) => ({
    first: () => db.query(sql).get(...args),
    all: () => ({ results: db.query(sql).all(...args) }),
    run: () => db.query(sql).run(...args),
  }) }) },
  MEDIA: {
    put: (key: string, data: Uint8Array) => files.set(key, data),
    head: (key: string) => files.has(key) && { size: files.get(key)!.length },
    get: (key: string) => ({ body: files.get(key) }),
    delete: (key: string) => files.delete(key),
  },
};
mock.module('cloudflare:workers', () => ({ env }));
mock.module('@tanstack/react-router', () => ({ createFileRoute: () => (route: any) => route.server.handlers }));
const { Route: reports } = await import('../../src/routes/api/reports') as any;
const { Route: challenge } = await import('../../src/routes/api/reports.challenge') as any;
const { Route: single } = await import('../../src/routes/api/reports.$id') as any;
const { Route: bundle } = await import('../../src/routes/api/reports.$id.bundle') as any;
const { Route: feed } = await import('../../src/routes/api/changelog') as any;
const { Route: media } = await import('../../src/routes/media.$') as any;
const { Route: telemetry } = await import('../../src/routes/api/telemetry') as any;
const sha = (body: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(body).digest('hex');
const mockVars = { GITHUB_REPORTS_TOKEN: 'fixture', REPORTS_IP_SALT: 'fixture', REPORTS_POW_DIFFICULTY: '8', RATE_LIMITS: 'on' };
const oldVars = Object.fromEntries(Object.keys(mockVars).map(k => [k, process.env[k]]));
const originalFetch = globalThis.fetch;

beforeAll(() => {
  const dir = new URL('../../migrations/', import.meta.url);
  for (const name of readdirSync(dir).filter(n => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(name, dir), 'utf8'));
  db.exec("INSERT INTO users(id, display_name, token_hash, is_admin) VALUES (1,'Private Reporter','one',1),(2,'Member','two',0)");
  for (const [key, scope, owner] of [
    ['app', 'report:write', 1], ['admin', 'read', 1], ['all', 'all', 1], ['member', 'read', 2],
  ] as const) {
    db.run('INSERT INTO api_tokens(user_id, token_hash, scopes) VALUES (?,?,?)', [owner, sha(key), scope]);
  }
  db.run("INSERT INTO sessions(user_id, token_hash, expires) VALUES (1,?,'2099-01-01')", [sha('cookie')]);
  Object.assign(process.env, mockVars);
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    issues.push(JSON.parse(String(init.body)));
    return Response.json({ number: 42, html_url: 'https://example.invalid/issues/42' });
  }) as typeof fetch;
});
beforeEach(() => {
  files.clear();
  issues.length = 0;
  db.exec('DELETE FROM reports; DELETE FROM report_nonces; DELETE FROM telemetry; DELETE FROM changelog;');
});
afterAll(() => {
  db.close();
  globalThis.fetch = originalFetch;
  for (const [key, val] of Object.entries(oldVars)) if (val == null) delete process.env[key]; else process.env[key] = val;
  mock.restore();
});

const origin = 'https://tracker.invalid';
function call(routes: any, path: string, token = '', init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token === 'cookie') headers.set('cookie', 'iosonand_session=cookie');
  else if (token) headers.set('authorization', 'Bearer ' + token);
  const request = new Request(origin + path, { ...init, headers });
  return routes[request.method]({ request, params: { id: path.split('/')[3], _splat: path.slice(7) } });
}

const privateLog = 'OneOS 0.5.183; OneiOS runtime 0.1.93\nnative upgrade: 24B156 -> 24C69\n0 ms: check\n8790 ms: failed at check_copy: copied iOS data differs';
const zip = makeZip([{ name: 'upgrade.txt', text: privateLog }], 0);
const device_fp = '8595693099b1427391b254b7b68d7c6d';
async function metadata() {
  const { upgrade_failure, ...c } = await (await call(challenge, '/api/reports/challenge', 'app')).json();
  expect(upgrade_failure).toBe(true);
  const prefix = `oneios-report-v1:${c.nonce}:${device_fp}:${sha(zip)}::`;
  let counter = 0;
  while (!sha(prefix + counter).startsWith('00') && counter < 65536) counter++;
  return { kind: 'upgrade_failure', cause: 'integrity', attestation: { ...c, device_fp, counter } };
}
function upload(fields: object, body = zip, token = 'app') {
  return call(reports, '/api/reports', token, {
    method: 'POST', body, headers: {
      'content-type': 'application/zip', 'content-length': String(body.length),
      'x-oneios-report': btoa(JSON.stringify(fields)),
    },
  });
}

test('automatic upgrade: only a coarse cause is public, one private bundle even on concurrent retries', async () => {
  const [a, b] = await Promise.all([metadata(), metadata()]);
  const replies = await Promise.all([upload(a), upload(b)]);
  for (const r of replies) expect([201, 202]).toContain(r.status);
  const rows = await Promise.all(replies.map(r => r.json()));
  expect(rows.filter(r => r.duplicate)).toHaveLength(1);
  expect(rows[0].report.id).toEqual(rows[1].report.id);
  const id = rows[0].report.id;
  const path = '/api/reports/' + id;
  expect(files.size).toBe(1);
  expect(issues).toHaveLength(1);
  const cause = 'iOS upgrade failed: integrity.';
  expect(issues[0].body).toEqual(`${cause}\n\nReport: ${origin}/reports/${id}`);
  const list = await (await call(reports, '/api/reports')).json();
  const detail = await (await call(single, path)).json();
  expect(list.total).toBe(1);
  expect(list.reports[0].broken_excerpt).toBe(cause);
  expect(detail.report).toMatchObject({ broken: cause, works: '', changed: '', device_model: '', device_slug: null,
    app_version: '', runtime_version: '', metrics: null, settings: [], redactions: {}, has_bundle: true, attested: true });
  expect((await (await call(feed, '/api/changelog')).json()).total).toBe(0);
  const publicText = JSON.stringify([list, detail, rows, issues]);
  for (const s of ['Private Reporter', '24C69', '0.5.183', 'check_copy', device_fp, 'bundle_bytes', 'bundle_key', 'upgrade_id', 'ip_hash']) {
    expect(publicText).not.toContain(s);
  }
  expect(db.query('SELECT device_fp FROM reports').get()).toEqual({ device_fp: '' });
  expect((await call(media, '/media/' + [...files.keys()][0])).status).toBe(404);
  for (const [token, status] of [['', 401], ['app', 403], ['member', 403], ['admin', 200], ['all', 200], ['cookie', 200]] as const) {
    const r = await call(bundle, path + '/bundle', token);
    expect(r.status).toBe(status);
    if (r.ok) expect(sha(new Uint8Array(await r.arrayBuffer()))).toBe(sha(zip));
  }
  expect((await upload(a)).status).toBe(409); // single-use challenge
  expect((await upload({ ...await metadata(), cause: 'other' })).status).toBe(409);
  expect(issues).toHaveLength(1);
  expect(files.size).toBe(1);
});

test('reject unapproved metadata, missing proof, incompatible upload paths and unredacted archives', async () => {
  const m = await metadata();
  expect((await (await call(challenge, '/api/reports/challenge', 'admin')).json()).upgrade_failure).toBe(false);
  expect((await upload(m, zip, 'all')).status).toBe(403);
  for (const patch of [{ kind: null }, { cause: 'anything' }, { attestation: null }, { broken: 'unexpected' },
    { device_model: 'unexpected' }, { metrics: {} }, { settings: [] }, { app_version: 'unexpected' },
    { unexpected: true }, { attestation: { ...m.attestation, extra: 1 } }]) {
    expect((await upload({ ...m, ...patch })).status).toBe(400);
  }
  const invalid = { ...m.attestation, sig: '0'.repeat(64) };
  expect((await upload({ ...m, attestation: invalid })).status).toBe(403);
  expect((await upload(m, new Uint8Array(65537))).status).toBe(413);
  expect((await upload(m, makeZip([{ name: 'other.txt', text: 'not upgrade' }], 0))).status).toBe(415);
  const extra = makeZip([{ name: 'upgrade.txt', text: privateLog }, { name: 'session.txt', text: '' }], 0);
  expect((await upload(m, extra)).status).toBe(415);
  expect((await upload(m, makeZip([{ name: 'upgrade.txt', text: 'SerialNumber: ABCDEFGHIJKLMN' }], 0))).status).toBe(422);
  expect((await call(reports, '/api/reports', 'app', { method: 'POST', body: JSON.stringify({ ...m, broken: 'unexpected' }),
    headers: { 'content-type': 'application/json' } })).status).toBe(400);
  expect(files.size).toBe(0);
  expect(issues).toHaveLength(0);
  for (let n = 0; n < 3; n++) {
    const manual = await call(reports, '/api/reports', 'app', { method: 'POST', body: '{"broken":"manual"}',
      headers: { 'content-type': 'application/json' } });
    expect(manual.status).toBe(201);
  }
  expect((await upload(m)).status).toBe(429);
});

test('manual reports keep their changelog; private report and telemetry fields need explicit admin read access', async () => {
  const hidden = { settings: ['private_setting'], metrics: { fps: { avg: 80, samples: [{ t: 10, v: 80 }] } } };
  const r = await call(reports, '/api/reports', 'app', { method: 'POST', body: JSON.stringify({ broken: 'manual', ...hidden }),
    headers: { 'content-type': 'application/json' } });
  expect(r.status).toBe(201);
  const { report } = await r.json();
  expect(report.broken).toBe('manual');
  expect((await (await call(feed, '/api/changelog')).json()).changelog[0].who).toBe('Private Reporter');
  db.run("INSERT INTO telemetry(settings, metrics, metrics_sha256, device_fp) VALUES (?,?, 'fixture','test')",
    [JSON.stringify(hidden.settings), JSON.stringify(hidden.metrics)]);
  for (const token of ['app', 'member', 'admin', 'all', 'cookie']) {
    const s = (await (await call(single, '/api/reports/' + report.id, token)).json()).report;
    const t = (await (await call(telemetry, '/api/telemetry', token)).json()).sessions[0];
    const privileged = ['admin', 'all', 'cookie'].includes(token);
    for (const row of [s, t]) {
      expect(!!row.settings?.length).toBe(privileged);
      expect(!!row.metrics.fps.samples).toBe(privileged);
    }
  }
});
