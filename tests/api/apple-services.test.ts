import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { applies, groupAreas } from '../../src/lib/areas';
import { BASE, LOCAL, ROOT, adminLogin, call, cleanupCall, scrubChangelog, signup, type Who } from './helpers';

const MIGRATIONS_DIR = path.join(import.meta.dir, '..', '..', 'migrations');

describe('apple services migration & area grouping', () => {
  test('migration 0030 seeds areas, apple_services table, and s24-ultra defaults cleanly', () => {
    const db = new Database(':memory:');
    try {
      db.run('PRAGMA foreign_keys = ON');
      const files = readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith('.sql') && f <= '0029_remove_missing_vios_fork.sql')
        .sort();
      for (const f of files) db.exec(readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
      db.run(`INSERT INTO devices (slug, name, base, ios_version) VALUES ('s24-ultra', 'Galaxy S24 Ultra', 'oneios', 'iOS 27.2.1')`);

      db.exec(readFileSync(path.join(MIGRATIONS_DIR, '0030_apple_services.sql'), 'utf8'));

      const areas = db.query("SELECT slug, scope FROM areas WHERE slug IN ('apple-services', 'apple-account') ORDER BY slug").all();
      expect(areas).toEqual([
        { slug: 'apple-account', scope: 'all' },
        { slug: 'apple-services', scope: 'all' },
      ]);
      const statuses = db
        .query("SELECT area_slug, state, os FROM device_status WHERE device_slug = 's24-ultra' ORDER BY area_slug")
        .all();
      expect(statuses).toEqual([
        { area_slug: 'apple-account', state: 'broken', os: 'ios' },
        { area_slug: 'apple-services', state: 'works', os: 'ios' },
      ]);
      const record = db
        .query("SELECT auth_method, signed_out, signed_in FROM apple_services WHERE device_slug = 's24-ultra'")
        .get();
      expect(record).toEqual({
        auth_method: 'signed-out-only',
        signed_out: 'App Store browsing, Weather, Apple Music browsing',
        signed_in: '',
      });
    } finally {
      db.close();
    }
  });

  test('groupAreas puts apple-services and apple-account under Apple services and both apply to all phones', () => {
    const groups = groupAreas(
      [
        { slug: 'boot', scope: 'all' },
        { slug: 'apple-services', scope: 'all' },
        { slug: 'apple-account', scope: 'all' },
      ],
      (a) => a.slug,
    );
    const apple = groups.find((g) => g.category.id === 'apple-services');
    expect(apple?.category.name).toBe('Apple services');
    expect(apple?.items.map((i) => i.slug)).toEqual(['apple-services', 'apple-account']);
    expect(applies({ scope: 'all' }, { base: 'other' })).toBe(true);
    expect(applies({ scope: 'all' }, { base: 'oneios' })).toBe(true);
  });
});

describe.skipIf(!LOCAL)('apple services API and CLI', () => {
  const run = crypto.randomUUID().slice(0, 10);
  const phone = `t-apple-${run}`;
  let admin: Who;
  let alice: Awaited<ReturnType<typeof signup>>;
  let bob: Awaited<ReturnType<typeof signup>>;

  beforeAll(async () => {
    admin = await adminLogin();
    alice = await signup('apple-a', run, crypto.randomUUID());
    bob = await signup('apple-b', run, crypto.randomUUID());
    expect((await call('POST', '/api/devices', { who: admin, body: { slug: phone, name: phone, base: 'other' } })).status).toBe(201);
    const claim = await call('POST', '/api/claims', { who: alice.who, body: { device_slug: phone, note: 'test' } });
    expect(claim.status).toBe(201);
    expect((await call('POST', `/api/claims/${claim.body.claim.id}/approve`, { who: admin })).status).toBe(200);
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    await cleanupCall('DELETE', `/api/devices/${phone}`, admin);
    for (const u of [alice, bob]) if (u) await cleanupCall('DELETE', `/api/users/${u.id}`, admin);
    scrubChangelog(run);
  }, 60_000);

  test('tracks apple-services and apple-account areas plus auth_method record with scope and CLI support', async () => {
    // Both new areas work on non-OneiOS devices too (scope = all).
    const s1 = await call('PUT', `/api/status/${phone}/apple-services`, {
      who: alice.who,
      body: { state: 'works', detail: 'Signed-out App Store and Weather browse', source: 'https://example.org/log' },
    });
    expect(s1.status).toBe(200);
    const s2 = await call('PUT', `/api/status/${phone}/apple-account`, {
      who: alice.who,
      body: { state: 'broken', detail: 'No Apple ID login or App Store downloads yet', source: 'https://example.org/log' },
    });
    expect(s2.status).toBe(200);

    // Public read starts null; anonymous and non-maintainer writes are refused.
    expect((await call('GET', `/api/devices/${phone}/apple-services`)).body).toEqual({ apple_services: null });
    expect((await call('PUT', `/api/devices/${phone}/apple-services`, { body: { auth_method: 'on-device' } })).status).toBe(401);
    expect((await call('PUT', `/api/devices/${phone}/apple-services`, { who: bob.who, body: { auth_method: 'on-device' } })).status).toBe(403);
    expect((await call('PUT', `/api/devices/${phone}/apple-services`, { who: alice.who, body: { auth_method: 'bogus' } })).status).toBe(400);
    expect((await call('PUT', `/api/devices/${phone}/apple-services`, { who: alice.who, body: { limitations: 'missing auth' } })).status).toBe(400);

    // Maintainer records one-off-script auth method + signed_out/signed_in/limitations.
    const put = await call('PUT', `/api/devices/${phone}/apple-services`, {
      who: alice.who,
      body: {
        auth_method: 'one-off-script',
        signed_out: ['App Store browsing', 'Weather'],
        signed_in: ['Apple Account sign-in'],
        limitations: 'App Store app downloads still fail',
        detail: 'Uses one-time token import script on host',
        source: 'https://example.org/script',
      },
    });
    expect(put.status).toBe(200);
    expect(put.body.apple_services).toMatchObject({
      device_slug: phone,
      auth_method: 'one-off-script',
      auth_method_label: 'One-off script / token import',
      signed_out: ['App Store browsing', 'Weather'],
      signed_in: ['Apple Account sign-in'],
      limitations: 'App Store app downloads still fail',
    });

    // Appears on device detail response.
    const dev = await call('GET', `/api/devices/${phone}`);
    expect(dev.body.device.apple_services).toMatchObject({
      auth_method: 'one-off-script',
      signed_out: ['App Store browsing', 'Weather'],
    });

    // Token scope enforcement: fork:write is 403; status:write works via CLI apple-set!
    const forkKey = await call('POST', '/api/tokens', { who: alice.who, body: { name: `fk-${run}`, scopes: ['fork:write'] } });
    expect(
      (await call('PUT', `/api/devices/${phone}/apple-services`, { who: { token: forkKey.body.token }, body: { auth_method: 'mac-required' } })).status,
    ).toBe(403);

    const stKey = await call('POST', '/api/tokens', { who: alice.who, body: { name: `st-${run}`, scopes: ['status:write'] } });
    const cli = Bun.spawnSync(
      [
        'node',
        path.join(ROOT, 'cli.mjs'),
        'apple-set',
        phone,
        '--auth',
        'mac-required',
        '--signed-out',
        'App Store browsing, Weather, Apple Music browsing',
        '--signed-in',
        '',
        '--limitations',
        'Needs a Mac to provision tokens; downloads broken',
        '--source',
        'https://example.org/mac',
      ],
      {
        cwd: ROOT,
        env: { ...process.env, TRACKER_URL: BASE, TRACKER_TOKEN: stKey.body.token },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    expect(cli.exitCode).toBe(0);
    const cliBody = JSON.parse(cli.stdout.toString());
    expect(cliBody.apple_services).toMatchObject({
      auth_method: 'mac-required',
      auth_method_label: 'Requires a Mac',
      signed_out: ['App Store browsing', 'Weather', 'Apple Music browsing'],
      signed_in: [],
    });

    // Delete works and clears the record.
    expect((await call('DELETE', `/api/devices/${phone}/apple-services`, { who: alice.who })).status).toBe(200);
    expect((await call('GET', `/api/devices/${phone}/apple-services`)).body).toEqual({ apple_services: null });
  }, 40_000);
});
