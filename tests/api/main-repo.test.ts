import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { BASE, LOCAL, adminLogin, call, cleanupCall, localSql, scrubChangelog, signup, type Who } from './helpers';

// Only local D1 can give the two throwaway users their test GitHub logins.
describe.skipIf(!LOCAL)('main repo per phone', () => {
  const run = crypto.randomUUID().slice(0, 12);
  const phone = `t-main-${run}`;
  const otherPhone = `t-other-${run}`;
  const path = `/api/devices/${phone}`;
  const owner = `alpha-${run}`;
  const collaborator = `beta-${run}`;
  const original = `${owner}/original`;
  const replacement = `${collaborator}/replacement`;
  const unrelated = `${owner}/unrelated`;
  const forks = new Map<string, number>();
  let admin: Who;
  let alice: Awaited<ReturnType<typeof signup>>;
  let bob: Awaited<ReturnType<typeof signup>>;
  function cli(token: string, ...args: string[]) {
    const proc = Bun.spawnSync(['node', 'cli.mjs', ...args], {
      env: { ...process.env, TRACKER_URL: BASE, TRACKER_TOKEN: token }, stdout: 'pipe', stderr: 'pipe',
    });
    expect(proc.exitCode).toBe(0);
    return JSON.parse(proc.stdout.toString());
  }
  const patch = (who: Who, body: object) => call('PATCH', path, { who, body });

  beforeAll(async () => {
    admin = await adminLogin();
    alice = await signup('main-a', run, crypto.randomUUID());
    bob = await signup('main-b', run, crypto.randomUUID());
    expect(localSql(`UPDATE users SET github_login = '${owner}' WHERE id = ${alice.id};
                     UPDATE users SET github_login = '${collaborator}' WHERE id = ${bob.id}`).ok).toBe(true);
    for (const slug of [phone, otherPhone]) {
      expect((await call('POST', '/api/devices', { who: admin, body: { slug, name: slug } })).status).toBe(201);
    }
    for (const [who, repo, device] of [
      [alice.who, original, phone],
      [bob.who, replacement, phone],
      [alice.who, unrelated, otherPhone],
    ] as const) {
      const r = await call('POST', '/api/repos/claim', { who, body: { repo, device } });
      expect(r.status).toBe(200);
      forks.set(repo, r.body.fork.id);
    }
    // Alice co-maintains the replacement. Bob only maintains the replacement.
    const add = await call('POST', `/api/forks/${forks.get(replacement)}/maintainers`, { who: bob.who, body: { github_login: owner } });
    expect(add.status).toBe(200);
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    for (const id of forks.values()) await cleanupCall('DELETE', `/api/forks/${id}`, admin);
    for (const slug of [phone, otherPhone]) await cleanupCall('DELETE', `/api/devices/${slug}`, admin);
    for (const user of [alice, bob]) if (user) await cleanupCall('DELETE', `/api/users/${user.id}`, admin);
    scrubChangelog(run);
  }, 60_000);

  beforeEach(async () => {
    expect((await patch(admin, { main_repo: original })).status).toBe(200);
  });

  test('switch by name and back by id, preserving support and updating inherited access', async () => {
    const status = { state: 'in-progress', detail: 'Local test fixture', source: 'tests/api/main-repo.test.ts' };
    expect((await call('PUT', `/api/status/${phone}/touch`, { who: alice.who, body: status })).status).toBe(200);
    const before = (await call('GET', path)).body.device;
    const history = (await call('GET', `${path}/history`)).body.history;
    expect(history).toHaveLength(1);
    expect((await patch(bob.who, { main_repo: replacement })).status).toBe(403);
    const changed = await patch(alice.who, { main_repo: `https://github.com/${replacement.toUpperCase()}.git` });
    expect(changed.status).toBe(200);
    expect(changed.body.device).toMatchObject({ main_repo: replacement, main_fork_id: forks.get(replacement) });
    const after = (await call('GET', path)).body.device;
    expect(after.supported_by).toEqual(before.supported_by.toReversed().map((s: any) => ({ ...s, is_main: s.repo === replacement })));
    expect(after.statuses).toEqual([]);
    expect((await call('GET', `${path}/history`)).body.history).toEqual([]);
    expect((await call('GET', `${path}?repo=${original}`)).body.device.statuses).toEqual(before.statuses);
    expect((await call('GET', `${path}/history?repo=${original}`)).body.history).toEqual(history);
    expect((await call('GET', `/api/forks/${forks.get(replacement)}`)).body.fork.supports[0].is_main).toBe(true);
    expect((await call('GET', `/api/forks/${forks.get(original)}`)).body.fork.supports[0].is_main).toBe(false);
    expect((await call('GET', '/api/auth/me', { who: bob.who })).body.maintains).toContain(phone);
    expect((await patch(bob.who, { main_fork_id: forks.get(original) })).status).toBe(403);
    const back = await patch(alice.who, { main_fork_id: forks.get(original) });
    expect(back.status).toBe(200);
    expect(back.body.device.main_repo).toBe(original);
    expect(back.body.device.statuses).toEqual(before.statuses);
    expect((await call('GET', '/api/auth/me', { who: bob.who })).body.maintains).not.toContain(phone);
    expect((await call('GET', '/api/changelog')).body.changelog.some((e: any) => e.summary.includes(phone) && e.summary.includes(replacement))).toBe(true);
  });

  test('a maintainer can publish a separate report without changing the phone or another repo', async () => {
    const q = `?repo=${replacement}`;
    const who = bob.who;
    const evidence = { detail: 'Local test fixture', source: 'tests/api/main-repo.test.ts' };
    const cell = `/api/status/${phone}/touch`;
    expect((await call('PUT', cell, { who: admin, body: { state: 'in-progress', ...evidence } })).status).toBe(200);
    expect((await call('PUT', cell, { who, body: { state: 'works', ...evidence } })).status).toBe(403);
    expect((await call('PUT', cell + q, { who, body: { state: 'works', ...evidence, os_version: 'iOS 18' } })).status).toBe(200);
    expect((await patch(who, { repo: replacement, status: 'works', best_result: 'Touch works' })).status).toBe(200);
    expect((await patch(who, { repo: replacement, status: 'broken', name: 'Renamed' })).status).toBe(403);
    expect((await patch(admin, { main_repo: replacement, status: 'broken' })).status).toBe(400);
    expect((await call('GET', path + q + '&fork_id=1')).status).toBe(400);
    expect((await call('GET', path + '?repo=' + unrelated)).status).toBe(404);
    expect((await call('GET', '/api/status' + q)).status).toBe(400);
    const feature = await call('POST', path + '/features' + q, { who, body: { name: 'Stylus', state: 'works', ...evidence } });
    expect(feature.status).toBe(201);
    expect((await call('DELETE', path + '/features/' + feature.body.feature.id, { who: admin })).status).toBe(404);
    const form = new FormData();
    form.set('device', phone);
    form.set('feature_id', String(feature.body.feature.id));
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 3, 8, 2, 0, 0, 0, ...Array(40).fill(7)]);
    form.set('file', new Blob([png], { type: 'image/png' }), 'proof.png');
    const proof = await call('POST', '/api/media', { who, form, headers: { 'x-requested-with': 'iosonand' } });
    expect(proof.status).toBe(201);
    expect(proof.body.media.fork_id).toBe(forks.get(replacement));
    const mainChange = (await call('GET', path + '/history')).body.history[0];
    expect((await call('PATCH', '/api/media/' + proof.body.media.id, { who, body: { history_id: mainChange.id } })).status).toBe(400);
    expect((await call('DELETE', '/api/media/' + proof.body.media.id, { who })).status).toBe(200);
    expect((await call('PUT', path + '/apple-services' + q, { who, body: { auth_method: 'on-device', ...evidence } })).status).toBe(200);
    expect((await call('PUT', path + '/gpu' + q, { who, body: { method: 'gles', ...evidence } })).status).toBe(200);
    expect((await call('POST', path + '/gpu/issues' + q, { who, body: { title: 'Local issue', ...evidence } })).status).toBe(201);
    const other = (await call('GET', path + '?fork_id=' + forks.get(replacement))).body.device;
    expect(other).toMatchObject({ name: phone, main_repo: original, result_repo: replacement, status: 'works',
      best_result: 'Touch works', ios_version: 'iOS 18', apple_services: { auth_method: 'on-device' }, gpu_accel: { method: 'gles' } });
    expect(other.statuses[0].state).toBe('works');
    const page = await call('GET', `/device/${phone}?repo=${encodeURIComponent(replacement)}`);
    expect(page.status).toBe(200);
    const selector = page.body.match(/<select [^>]*id="result-repo"[^>]*>[\s\S]*?<\/select>/)?.[0];
    expect(selector).toContain(original);
    expect(selector).toContain(replacement);
    expect(selector).toContain('(main)');
    expect(selector).toContain('1 working');
    expect(page.body).toContain('Back to main');
    expect(other.features[0].name).toBe('Stylus');
    expect(other.gpu_issues[0].title).toBe('Local issue');
    expect((await call('GET', path + '/history' + q)).body.history[0]).toMatchObject({ state: 'works', old_state: null });
    const main = (await call('GET', path)).body.device;
    expect(main).toMatchObject({ result_repo: original, gpu_accel: null, apple_services: null, features: [], gpu_issues: [] });
    expect(main.statuses[0].state).toBe('in-progress');
    expect(main.supported_by.find((s: any) => s.repo === replacement)).toMatchObject({ status: 'works', best_result: 'Touch works', works: 1, in_progress: 0 });
    expect((await call('GET', '/api/gpu/issues?device=' + phone)).body.issues).toHaveLength(0);
    expect((await call('GET', '/api/status?device=' + phone + '&repo=' + replacement)).body.statuses[0].state).toBe('works');
  });

  test('takeovers require an unmaintained main and admin review, preserving both reports', async () => {
    const url = '/api/takeovers';
    const old = `${owner}/old`;
    const request = (who: Who, repo = replacement, extra = {}) =>
      call('POST', url, { who, body: { device: phone, repo, note: 'Local test build and evidence', ...extra } });
    const decide = (who: Who, id: number, decision = 'approve') => call('POST', `${url}/${id}/${decision}`, { who });
    expect((await call('GET', url)).status).toBe(401);
    expect((await request(bob.who)).status).toBe(409);
    const added = await call('POST', '/api/forks', { who: admin, body: { device_slug: phone, repo: old } });
    expect(added.status).toBe(201);
    const oldId = added.body.fork.id;
    forks.set(old, oldId);
    expect((await patch(admin, { main_repo: old })).status).toBe(200);
    expect((await request(bob.who, original)).status).toBe(403);
    expect((await request(alice.who, unrelated)).status).toBe(403);
    expect((await request(bob.who, replacement, { current_fork_id: forks.get(original) })).status).toBe(409);
    expect((await request(bob.who, replacement, { note: ' ' })).status).toBe(400);
    expect((await request(bob.who, replacement, { current_fork_id: [] })).status).toBe(400);
    const first = await request(bob.who, replacement, { current_fork_id: oldId });
    expect(first.status).toBe(201);
    const t = first.body.takeover;
    expect(t).toMatchObject({ current_repo: old, replacement_repo: replacement, status: 'pending', user_id: bob.id });
    expect((await request(alice.who)).status).toBe(409);
    expect((await call('GET', url + '?device=' + phone, { who: alice.who })).body.takeovers).toEqual([]);
    expect((await call('GET', url + '?status=pending&device=' + phone, { who: admin })).body.takeovers).toEqual([t]);
    expect((await decide(bob.who, t.id)).status).toBe(403);
    expect((await call('DELETE', url + '/' + t.id, { who: alice.who })).status).toBe(403);
    expect((await call('DELETE', url + '/' + t.id, { who: bob.who })).body.takeover.status).toBe('withdrawn');
    expect((await decide(admin, t.id)).status).toBe(409);
    const stale = (await request(bob.who)).body.takeover.id;
    expect((await call('POST', '/api/repos/claim', { who: alice.who, body: { repo: old, device: phone } })).status).toBe(200);
    expect((await decide(admin, stale)).status).toBe(409);
    expect((await decide(admin, stale, 'reject')).body.takeover.status).toBe('rejected');
    expect((await call('GET', path)).body.device.main_repo).toBe(old);
    expect((await call('DELETE', `/api/forks/${oldId}/maintainer`, { who: alice.who })).status).toBe(200);
    const staleSelection = (await request(bob.who)).body.takeover.id;
    expect((await patch(admin, { main_repo: original })).status).toBe(200);
    expect((await patch(admin, { main_repo: old })).status).toBe(200);
    expect((await decide(admin, staleSelection)).status).toBe(409);
    const key = (await call('POST', '/api/tokens', { who: bob.who, body: { name: 'test', scopes: ['all'] } })).body.token;
    const scoped = (await call('POST', '/api/tokens', { who: bob.who, body: { name: 'test-status', scopes: ['status:write'] } })).body.token;
    expect((await request({ token: scoped })).status).toBe(403);
    cli(scoped, 'status-set', phone, 'touch', 'works', '--repo', replacement, '--detail', 'Local test fixture', '--source', 'tests/api/main-repo.test.ts');
    cli(scoped, 'device-set', phone, '--repo', replacement, '--status', 'works', '--best-result', 'Touch works');
    expect(cli('', 'device-get', phone, '--repo', replacement).device.result_repo).toBe(replacement);
    expect(cli('', 'status-get', '--device', phone, '--repo', replacement).statuses[0].state).toBe('works');
    const candidate = cli(key, 'takeover-request', phone, replacement, '--note', 'Local build and test fixture').takeover.id;
    expect(cli(key, 'takeover-list', '--device', phone, '--status', 'pending').takeovers[0].id).toBe(candidate);
    const competing = (await request(alice.who, original)).body.takeover.id;
    expect((await decide(admin, candidate)).body.takeover.status).toBe('approved');
    expect((await decide(admin, candidate)).status).toBe(409);
    expect((await decide(admin, competing)).status).toBe(409);
    expect((await call('GET', url + '?device=' + phone, { who: alice.who })).body.takeovers[0].status).toBe('rejected');
    const selected = (await call('GET', path)).body.device;
    expect(selected).toMatchObject({ main_repo: replacement, result_repo: replacement, status: 'works', best_result: 'Touch works' });
    expect(selected.statuses[0].state).toBe('works');
    expect(selected.supported_by.find((s: any) => s.repo === old).maintainer_count).toBe(0);
    expect((await call('GET', path + '?repo=' + old)).body.device.statuses).toHaveLength(0);
    expect((await call('GET', path + '/history')).body.history[0].state).toBe('works');
    const list = (await call('GET', '/api/devices?q=' + phone)).body.devices;
    expect(list.find((d: any) => d.slug === phone).statuses[0].state).toBe('works');
    expect((await call('DELETE', '/api/forks/' + oldId, { who: admin })).status).toBe(200);
    forks.delete(old);
  }, 60_000);

  test('no promotion of an unrelated repo, clearing, or partial changes to other fields', async () => {
    for (const body of [{ main_repo: unrelated }, { main_fork_id: forks.get(unrelated) }, { main_repo: '' }, { main_fork_id: null }]) {
      expect((await patch(alice.who, { ...body, name: 'Should stay unchanged' })).status).toBe(403);
    }
    expect((await patch(alice.who, { main_repo: replacement, base: 'other' })).status).toBe(403);
    expect((await patch(alice.who, { main_repo: `${owner}/missing` })).status).toBe(404);
    const device = (await call('GET', path)).body.device;
    expect(device).toMatchObject({ name: phone, main_repo: original });
    expect(device.supported_by).toHaveLength(2);
  });

  test('an approved device claim alone cannot assign or replace the main repo', async () => {
    expect((await patch(admin, { main_repo: '' })).body.device.main_repo).toBeNull();
    expect((await patch(alice.who, { main_repo: original })).status).toBe(403);
    const assigned = await patch(admin, { main_repo: unrelated });
    expect(assigned.body.device.supported_by[0]).toMatchObject({ repo: unrelated, support: 'primary', is_main: true });
    expect((await patch(alice.who, { main_repo: original })).status).toBe(200);
    expect((await call('GET', `/api/devices/${otherPhone}`)).body.device.main_repo).toBe(unrelated);
    expect((await call('DELETE', `/api/forks/${forks.get(unrelated)}/devices?device=${phone}`, { who: admin })).status).toBe(200);
    expect((await patch(admin, { main_repo: replacement })).status).toBe(200);
    expect((await call('DELETE', `/api/forks/${forks.get(replacement)}/maintainer`, { who: alice.who })).status).toBe(200);
    expect((await patch(alice.who, { name: phone })).status).toBe(200);
    expect((await patch(alice.who, { main_fork_id: forks.get(original) })).status).toBe(403);
    expect((await call('POST', `/api/forks/${forks.get(replacement)}/maintainers`, { who: bob.who, body: { github_login: owner } })).status).toBe(200);
  });

  test('moving a repo or unlinking support cannot hide the current selection', async () => {
    const fork = `/api/forks/${forks.get(original)}`;
    const unlink = `${fork}/devices?device=${phone}`;
    expect((await call('DELETE', unlink, { who: alice.who })).status).toBe(409);
    expect((await call('DELETE', unlink, { who: admin })).status).toBe(409);
    const moved = await call('PATCH', fork, { who: admin, body: { device_slug: otherPhone } });
    expect(moved.status).toBe(200);
    expect(moved.body.fork.supports).toContainEqual(expect.objectContaining({ device_slug: phone, is_main: true }));
    expect((await call('GET', path)).body.device.main_repo).toBe(original);
    expect((await patch(alice.who, { main_repo: replacement })).status).toBe(200);
    expect((await call('DELETE', unlink, { who: alice.who })).status).toBe(200);
    expect((await call('GET', path)).body.device.main_repo).toBe(replacement);
    expect((await patch(alice.who, { main_repo: original })).status).toBe(403);
  });
});
