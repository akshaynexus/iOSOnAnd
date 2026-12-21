import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import path from 'node:path';
import { BASE, LOCAL, ROOT, adminLogin, call, cleanupCall, localSql, scrubChangelog, signup, type Who } from './helpers';

describe.skipIf(!LOCAL)('repo rename', () => {
  const run = crypto.randomUUID().slice(0, 10);
  const original = `old-${run}`, owner = `new-${run}`, friend = `collab-${run}`;
  const phone = `t-rename-${run}`, extra = `t-extra-${run}`;
  const ids = new Set<number>();
  let admin: Who;
  let alice: Awaited<ReturnType<typeof signup>>;
  let bob: Awaited<ReturnType<typeof signup>>;
  const patch = (id: number, who: Who, body: object) => call('PATCH', `/api/forks/${id}`, { who, body });
  const get = async (id: number) => (await call('GET', `/api/forks/${id}`)).body.fork;
  const claim = async (repo: string, device = phone) => {
    const r = await call('POST', '/api/repos/claim', { who: alice.who, body: { repo, device } });
    if (r.body.fork) ids.add(r.body.fork.id);
    expect(r.status).toBe(200);
    return r.body;
  };

  beforeAll(async () => {
    admin = await adminLogin();
    alice = await signup('rename-a', run, crypto.randomUUID());
    bob = await signup('rename-b', run, crypto.randomUUID());
    const gh = Math.floor(Math.random() * 1e8) + 1e9;
    expect(localSql(`UPDATE users SET github_login = '${original}', github_id = ${gh}, github_linked_at = '2025-01-01' WHERE id = ${alice.id};
                     UPDATE users SET github_login = '${friend}' WHERE id = ${bob.id}`).ok).toBe(true);
    for (const slug of [phone, extra]) {
      expect((await call('POST', '/api/devices', { who: admin, body: { slug, name: slug } })).status).toBe(201);
    }
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    for (const id of ids) await cleanupCall('DELETE', `/api/forks/${id}`, admin);
    for (const slug of [phone, extra]) await cleanupCall('DELETE', `/api/devices/${slug}`, admin);
    for (const user of [alice, bob]) if (user) await cleanupCall('DELETE', `/api/users/${user.id}`, admin);
    scrubChangelog(run);
  }, 60_000);

  test('a renamed GitHub account can rename in place, keeping links, keys and both sides of lineage', async () => {
    const old = `${original}/viOS`, repo = `${owner}/new-name`;
    const { fork, claim: initial } = await claim(old);
    const other = await call('POST', '/api/forks', { who: admin, body: { device: extra, repo: `${friend}/child` } });
    const child = other.body.fork.id;
    ids.add(child);
    const add = (id: number, path: string, body: object) => call('POST', `/api/forks/${id}/${path}`, { who: admin, body });
    expect((await add(child, 'lineage', { base: old, relation: 'fork-of' })).status).toBe(200);
    expect((await add(fork.id, 'lineage', { base: 'upstream/base', relation: 'uses' })).status).toBe(200);
    expect((await add(fork.id, 'devices', { device: extra, support: 'ported' })).status).toBe(200);
    expect(localSql(`UPDATE users SET github_login = '${owner}' WHERE id = ${alice.id}`).ok).toBe(true);
    const before = await get(fork.id);
    const change = await patch(fork.id, alice.who, { repo: `https://github.com/${repo}.git`, url: `https://github.com/${repo}`, branch: 'next' });
    expect(change.status).toBe(200);
    expect(change.body.fork).toMatchObject({ id: fork.id, repo, url: `https://github.com/${repo}`, branch: 'next' });
    const after = await get(fork.id);
    expect(after.supports).toEqual(before.supports);
    expect(after.maintainers).toEqual(before.maintainers);
    expect(after.based_on).toEqual(before.based_on);
    expect((await get(child)).based_on[0]).toMatchObject({ base: repo, base_repo_url: `https://github.com/${repo}` });
    const device = (await call('GET', `/api/devices/${phone}`)).body.device;
    expect(device).toMatchObject({ main_fork_id: fork.id, main_repo: repo });
    expect(device.supported_by).toHaveLength(1);
    expect(device.supported_by[0]).toMatchObject({ repo, is_main: true });
    expect((await call('GET', `/api/forks?repo=${old}`)).body.total).toBe(0);
    const again = await claim(repo);
    expect(again).toMatchObject({ already: true, claim: { id: initial.id, repo, fork_id: fork.id } });
    expect((await call('GET', '/api/auth/me', { who: alice.who })).body.maintains_repos).toContain(repo);
    const changedCase = await patch(fork.id, alice.who, { repo: repo.toUpperCase() });
    expect(changedCase.body.fork.url).toBe(`https://github.com/${repo.toUpperCase()}`);
  }, 40_000);

  test('a matching repeat owner claim after a username change reuses the main fork', async () => {
    const old = `${original}/same-name`, repo = `${owner}/same-name`;
    expect(localSql(`UPDATE users SET github_login = '${original}' WHERE id = ${alice.id}`).ok).toBe(true);
    const first = await claim(old, extra);
    expect((await call('PATCH', `/api/devices/${extra}`, { who: admin, body: { main_repo: old } })).status).toBe(200);
    expect(localSql(`UPDATE users SET github_login = '${owner}' WHERE id = ${alice.id}`).ok).toBe(true);
    const next = await claim(repo, extra);
    expect(next.fork).toMatchObject({ id: first.fork.id, repo, url: `https://github.com/${repo}` });
    expect(next.claim.id).toBe(first.claim.id);
    expect(next.already).toBe(true);
    expect((await call('GET', `/api/devices/${extra}`)).body.device).toMatchObject({ main_repo: repo, main_fork_id: first.fork.id });
    expect((await claim(repo, extra)).fork.id).toBe(first.fork.id);
  }, 40_000);

  test('a device editor or collaborator cannot redirect someone else’s fork, even to their own repo', async () => {
    const { fork } = await claim(`${owner}/owned`);
    const target = `${friend}/mine`;
    expect((await patch(fork.id, alice.who, { repo: target, notes: 'unwanted' })).status).toBe(403);
    expect((await call('POST', `/api/forks/${fork.id}/maintainers`, { who: alice.who, body: { github_login: friend } })).status).toBe(200);
    expect((await patch(fork.id, bob.who, { repo: target, notes: 'unwanted' })).status).toBe(403);
    expect((await patch(fork.id, bob.who, { notes: 'shared edit' })).status).toBe(200);
    expect((await get(fork.id)).repo).toBe(fork.repo);
    expect((await patch(fork.id, admin, { repo: target })).body.fork.repo).toBe(target);
  }, 20_000);

  test('invalid or conflicting names cannot partially change the fork', async () => {
    const { fork } = await claim(`${owner}/one`);
    const { fork: other } = await claim(`${owner}/two`);
    for (const repo of [null, '', 'wrong', 'https://example.org/bad/name']) {
      expect((await patch(fork.id, alice.who, { repo, branch: 'unwanted' })).status).toBe(400);
    }
    const taken = await patch(fork.id, alice.who, { repo: other.repo.toUpperCase(), branch: 'unwanted' });
    expect(taken.status).toBe(409);
    expect(taken.body.hint).toContain(String(other.id));
    expect((await get(fork.id))).toMatchObject({ repo: fork.repo, branch: fork.branch, url: fork.url });
    expect((await get(other.id)).repo).toBe(other.repo);
  }, 20_000);

  test('CLI fork-set --new-repo renames in place and keeps custom URLs intact', async () => {
    const custom = 'https://codeberg.org/example/custom-vios';
    const { fork } = await claim(`${owner}/cli-old`);
    expect((await patch(fork.id, alice.who, { url: custom })).status).toBe(200);
    const keyRes = await call('POST', '/api/tokens', {
      who: alice.who,
      body: { name: `cli-${run}`, scopes: ['fork:write'] },
    });
    expect(keyRes.status).toBe(201);
    const nextRepo = `${owner}/cli-new`;
    const cli = Bun.spawnSync(['node', path.join(ROOT, 'cli.mjs'), 'fork-set', fork.repo, '--new-repo', nextRepo], {
      cwd: ROOT,
      env: { ...process.env, TRACKER_URL: BASE, TRACKER_TOKEN: keyRes.body.token },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(cli.exitCode).toBe(0);
    const body = JSON.parse(cli.stdout.toString());
    expect(body.fork).toMatchObject({ id: fork.id, repo: nextRepo, url: custom });
    expect((await get(fork.id))).toMatchObject({ id: fork.id, repo: nextRepo, url: custom });
  }, 20_000);
});
