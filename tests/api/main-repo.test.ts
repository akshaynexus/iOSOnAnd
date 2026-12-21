import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { LOCAL, adminLogin, call, cleanupCall, localSql, scrubChangelog, signup, type Who } from './helpers';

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
    expect(after.statuses).toEqual(before.statuses);
    expect((await call('GET', `${path}/history`)).body.history).toEqual(history);
    expect((await call('GET', `/api/forks/${forks.get(replacement)}`)).body.fork.supports[0].is_main).toBe(true);
    expect((await call('GET', `/api/forks/${forks.get(original)}`)).body.fork.supports[0].is_main).toBe(false);
    expect((await call('GET', '/api/auth/me', { who: bob.who })).body.maintains).toContain(phone);
    expect((await patch(bob.who, { main_fork_id: forks.get(original) })).status).toBe(403);
    const back = await patch(alice.who, { main_fork_id: forks.get(original) });
    expect(back.status).toBe(200);
    expect(back.body.device.main_repo).toBe(original);
    expect((await call('GET', '/api/auth/me', { who: bob.who })).body.maintains).not.toContain(phone);
    expect((await call('GET', '/api/changelog')).body.changelog.some((e: any) => e.summary.includes(phone) && e.summary.includes(replacement))).toBe(true);
  });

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
