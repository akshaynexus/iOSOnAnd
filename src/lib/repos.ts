// src/lib/repos.ts — repo ownership: claims on a repo, their approval, and
// the repo's maintainers (repo_maintainers; a repo can have several: people
// collaborating on one port). forks.maintainer_user_id mirrors the first one.
//
// Who may claim (claimPath): the claimer's GitHub login, proven with a gist
// when it was linked, must be the repo's owner.
//   - the user's github_login equals OWNER (case-insensitive): approved at
//     once, method 'owner'.
//   - OWNER is a GitHub organization (its name is never a user's login): a
//     pending 'proof-file' claim with a nonce, 24 h. Verifying needs the file
//     (write the nonce alone to .iosonand-verify on the default branch, then
//     POST /api/repos/claim/{id}/verify; src/lib/repoproof.ts reads it) and
//     the claimer's login being a public member of the organization or a
//     contributor to the repo.
//   - a contributor to someone else's personal repo (GitHub lists their
//     commits): a pending 'review' claim that a maintainer of the repo, or an
//     admin, approves (collaborators join; nobody takes a repo over).
//   - anyone else: 403 (no GitHub account linked, or a personal repo they
//     have no commits in).
//   - an admin may approve (method becomes 'admin') or reject a pending claim.
//   - an untracked repo needs `device`; the claim creates its fork row
//     (fork_created = 1), which is removed again when the claim is rejected
//     or expires before anyone maintains the repo.
// On approval: a repo_maintainers row (more maintainers can join), an approved device
// claim for the fork's device (the user becomes its maintainer; its id is
// kept in repo_claims.device_claim_id), and a changelog line.

import { queryAll, queryFirst, exec, type BatchQuery } from '@/lib/db';
import { HttpError, MAINTAINERS_SQL, actorName, env, isAdmin, isMaintainer, nowIso, randomTokenString } from '@/lib/auth';
import type { UserRow } from '@/lib/auth';
import { appendChangelog } from '@/lib/changelog';
import { FORK_SELECT, findForkByRepo, isDefaultGithubUrl, isRepoMaintainer, loadForkRow, setSupport, syncOwnSupport, type ForkRow } from '@/lib/forks';
import { PROOF_PATH } from '@/lib/repoproof';

export const CLAIM_TTL_MS = 24 * 3600 * 1000;

export interface RepoClaimRow {
  id: number;
  user_id: number;
  repo: string;
  fork_id: number | null;
  device_slug: string | null;
  method: string;
  nonce: string;
  status: string;
  note: string;
  fork_created: number;
  device_claim_id: number | null;
  created: string;
  expires: string | null;
  decided: string | null;
  display_name?: string | null;
  github_login?: string | null;
}

export const REPO_CLAIM_SELECT = `SELECT rc.*, u.display_name, u.github_login FROM repo_claims rc LEFT JOIN users u ON u.id = rc.user_id`;

/** API shape. The nonce is shown to the claimant and admins, and only while the claim is pending. */
export function mapRepoClaim(r: RepoClaimRow, viewer: UserRow | null) {
  const own = !!viewer && (viewer.id === r.user_id || isAdmin(viewer));
  const pending = r.status === 'pending';
  return {
    id: r.id,
    repo: r.repo,
    fork_id: r.fork_id,
    device_slug: r.device_slug,
    user_id: r.user_id,
    user: { id: r.user_id, display_name: r.display_name ?? '', github_login: r.github_login ?? null },
    method: r.method,
    status: r.status,
    note: r.note ?? '',
    nonce: own && pending && r.method === 'proof-file' ? r.nonce : null,
    path: PROOF_PATH,
    created: r.created,
    expires: r.expires,
    decided: r.decided,
  };
}

export async function loadRepoClaim(id: string | number): Promise<RepoClaimRow> {
  if (!/^\d{1,15}$/.test(String(id))) throw new HttpError(404, 'unknown repo claim', 'repo claim ids are numeric');
  const r = await queryFirst<RepoClaimRow>(`${REPO_CLAIM_SELECT} WHERE rc.id = ?`, [Number(id)]);
  if (!r) throw new HttpError(404, 'unknown repo claim', 'GET /api/repos/claims lists your claims');
  return r;
}

/** Remove a fork row a claim created, when nobody maintains it and no other claim waits on it. */
async function dropCreatedFork(forkId: number | null, exceptClaim: number): Promise<void> {
  if (!forkId) return;
  const f = await queryFirst<{ id: number }>('SELECT id FROM forks WHERE id = ?', [forkId]);
  if (!f || (await queryFirst('SELECT 1 AS ok FROM repo_maintainers WHERE fork_id = ? LIMIT 1', [forkId]))) return;
  const other = await queryFirst(
    "SELECT 1 AS ok FROM repo_claims WHERE fork_id = ? AND id != ? AND status IN ('pending', 'approved') LIMIT 1",
    [forkId, exceptClaim],
  );
  if (other) return;
  const used = await queryFirst(
    'SELECT 1 AS ok FROM media WHERE fork_id = ? UNION SELECT 1 FROM repo_devices WHERE via_fork_id = ? UNION SELECT 1 FROM repo_lineage WHERE base_fork_id = ? LIMIT 1',
    [forkId, forkId, forkId],
  );
  if (used) return;
  await exec('DELETE FROM repo_devices WHERE fork_id = ?', [forkId]);
  await exec('UPDATE repo_lineage SET fork_id = NULL WHERE fork_id = ?', [forkId]);
  await exec('UPDATE repo_claims SET fork_id = NULL WHERE fork_id = ?', [forkId]);
  await exec('DELETE FROM forks WHERE id = ?', [forkId]);
}

/** Mark pending claims past their expiry 'expired' (and drop the forks they created). Cheap: indexed. */
export async function expireStaleClaims(): Promise<void> {
  const now = nowIso();
  const gone = await queryAll<{ id: number; fork_id: number | null; fork_created: number }>(
    "UPDATE repo_claims SET status = 'expired', decided = ? WHERE status = 'pending' AND expires IS NOT NULL AND expires < ? RETURNING id, fork_id, fork_created",
    [now, now],
  );
  for (const g of gone) if (g.fork_created) await dropCreatedFork(g.fork_id, g.id);
}

export function newNonce(): string {
  return `iosonand-verify-${randomTokenString(18)}`;
}

/** Owner check: the user's proven GitHub login is the repo's owner. */
export function ownsRepo(user: UserRow, repo: string): boolean {
  const owner = repo.split('/')[0].toLowerCase();
  return !!user.github_login && user.github_login.toLowerCase() === owner;
}

/**
 * Who may rename a fork to `nextRepo`:
 *   - an admin, or
 *   - a maintainer of the fork whose linked GitHub login owns `nextRepo` and
 *     who owns the current fork (either their login still owns `fork.repo` or
 *     they hold an approved 'owner' claim on it, covering a GitHub account rename).
 * Collaborators and device editors cannot redirect someone else's fork.
 */
export async function assertCanRenameFork(user: UserRow, fork: ForkRow, nextRepo: string): Promise<void> {
  if (isAdmin(user)) return;
  if (!user.github_login) {
    throw new HttpError(
      403,
      'link your GitHub account first',
      `renaming ${fork.repo} requires an admin or a linked GitHub account that owns ${nextRepo}`,
    );
  }
  if (!ownsRepo(user, nextRepo)) {
    throw new HttpError(
      403,
      'not the repo owner',
      `your linked GitHub account (@${user.github_login}) must own ${nextRepo} to rename ${fork.repo} to it`,
    );
  }
  if (!(await isRepoMaintainer(user.id, fork.id))) {
    throw new HttpError(403, 'not the repo owner', `only an admin or the owner of ${fork.repo} can rename it`);
  }
  if (ownsRepo(user, fork.repo)) return;
  const ownerClaim = await queryFirst(
    "SELECT 1 AS ok FROM repo_claims WHERE fork_id = ? AND user_id = ? AND method = 'owner' AND status = 'approved' LIMIT 1",
    [fork.id, user.id],
  );
  if (!ownerClaim) {
    throw new HttpError(403, 'not the repo owner', `only an admin or the GitHub owner who claimed ${fork.repo} can rename it`);
  }
}

/** Reject a rename when another fork already uses `nextRepo` (case-insensitive). */
export async function assertRepoAvailableForRename(fork: ForkRow, nextRepo: string): Promise<void> {
  const taken = await findForkByRepo(nextRepo);
  if (taken && taken.id !== fork.id) {
    throw new HttpError(
      409,
      'repo already tracked',
      `${taken.repo} is already fork #${taken.id}; update or remove that duplicate instead of renaming into it`,
    );
  }
}

/**
 * Statements to rename `fork` to `nextRepo` in place inside one D1 batch,
 * keeping `fork.id`, `devices.main_fork_id`, maintainers, support links,
 * media, both sides of lineage, repo claims, device-claim notes and porting
 * records in step.
 */
export function renameForkQueries(
  fork: ForkRow,
  nextRepo: string,
  opts?: { sets?: string[]; vals?: unknown[]; autoUrl?: boolean; now?: string },
): BatchQuery[] {
  const sets = opts?.sets ? [...opts.sets] : [];
  const vals = opts?.vals ? [...opts.vals] : [];
  const now = opts?.now ?? nowIso();
  sets.push('repo = ?');
  vals.push(nextRepo);
  if (opts?.autoUrl !== false && isDefaultGithubUrl(fork.url, fork.repo)) {
    sets.push('url = ?');
    vals.push(`https://github.com/${nextRepo}`);
  }
  sets.push('updated = ?');
  vals.push(now, fork.id);
  const oldPrefix = `maintainer of ${fork.repo} (`;
  const newPrefix = `maintainer of ${nextRepo} (`;
  return [
    { sql: `UPDATE forks SET ${sets.join(', ')} WHERE id = ?`, params: vals },
    // Lineage: drop any self-loop or colliding untracked row before rewriting both sides.
    { sql: 'DELETE FROM repo_lineage WHERE fork_id = ? AND base = ? COLLATE NOCASE', params: [fork.id, nextRepo] },
    {
      sql: `DELETE FROM repo_lineage
             WHERE (fork_id IS NULL OR fork_id != ?)
               AND repo = ? COLLATE NOCASE
               AND EXISTS (
                 SELECT 1 FROM repo_lineage cur
                  WHERE cur.fork_id = ?
                    AND cur.base = repo_lineage.base COLLATE NOCASE
                    AND cur.relation = repo_lineage.relation
               )`,
      params: [fork.id, nextRepo, fork.id],
    },
    { sql: 'UPDATE repo_lineage SET repo = ? WHERE fork_id = ?', params: [nextRepo, fork.id] },
    {
      sql: `DELETE FROM repo_lineage
             WHERE base = ? COLLATE NOCASE
               AND (base_fork_id IS NULL OR base_fork_id != ?)
               AND EXISTS (
                 SELECT 1 FROM repo_lineage cur
                  WHERE cur.base_fork_id = ?
                    AND cur.repo = repo_lineage.repo COLLATE NOCASE
                    AND cur.relation = repo_lineage.relation
               )`,
      params: [nextRepo, fork.id, fork.id],
    },
    {
      sql: 'UPDATE repo_lineage SET base = ?, base_fork_id = ?, base_exists = 1 WHERE base_fork_id = ? OR (base_fork_id IS NULL AND base = ? COLLATE NOCASE)',
      params: [nextRepo, fork.id, fork.id, fork.repo],
    },
    {
      sql: 'UPDATE OR IGNORE repo_lineage SET fork_id = ?, repo = ? WHERE repo = ? COLLATE NOCASE AND fork_id IS NULL',
      params: [fork.id, nextRepo, nextRepo],
    },
    {
      sql: 'UPDATE OR IGNORE repo_lineage SET base_fork_id = ?, base = ?, base_exists = 1 WHERE base = ? COLLATE NOCASE AND base_fork_id IS NULL',
      params: [fork.id, nextRepo, nextRepo],
    },
    { sql: 'DELETE FROM lineage_repos WHERE repo = ? COLLATE NOCASE', params: [nextRepo] },
    // Repo claims and device-claim notes that reference the old repo name.
    {
      sql: `DELETE FROM repo_claims
             WHERE status = 'pending'
               AND fork_id IS NULL
               AND repo = ? COLLATE NOCASE
               AND user_id IN (SELECT user_id FROM repo_claims WHERE fork_id = ? AND status = 'pending')`,
      params: [nextRepo, fork.id],
    },
    { sql: 'UPDATE repo_claims SET repo = ? WHERE fork_id = ?', params: [nextRepo, fork.id] },
    { sql: 'UPDATE claims SET note = ? WHERE note = ?', params: [supportedPhoneNote(nextRepo), supportedPhoneNote(fork.repo)] },
    {
      sql: `UPDATE claims SET note = REPLACE(note, ?, ?)
             WHERE id IN (SELECT device_claim_id FROM repo_claims WHERE fork_id = ? AND device_claim_id IS NOT NULL)
               AND INSTR(note, ?) = 1`,
      params: [oldPrefix, newPrefix, fork.id, oldPrefix],
    },
    { sql: 'UPDATE porting_records SET repo = ? WHERE repo = ? COLLATE NOCASE', params: [nextRepo, fork.repo] },
  ];
}

/**
 * When an owner claims `NEW_OWNER/REPO` and that name is not tracked yet, check
 * whether they already own and maintain a single fork with the same repo name
 * under a previous GitHub username (scoped to `device` when given). Narrowly
 * guarded so genuinely separate repos are never conflated.
 */
export async function findRenamedOwnerFork(user: UserRow, repo: string, device: string | null): Promise<ForkRow | null> {
  if (!ownsRepo(user, repo)) return null;
  const slash = repo.indexOf('/');
  if (slash < 1) return null;
  const newOwner = repo.slice(0, slash).toLowerCase();
  const repoName = repo.slice(slash + 1).toLowerCase();
  const rows = device
    ? await queryAll<ForkRow>(
        `${FORK_SELECT}
         WHERE f.id IN (SELECT fork_id FROM repo_maintainers WHERE user_id = ?)
           AND f.id IN (SELECT fork_id FROM repo_claims WHERE user_id = ? AND method = 'owner' AND status = 'approved' AND fork_id IS NOT NULL)
           AND (f.device_slug = ? OR EXISTS (SELECT 1 FROM repo_devices rd WHERE rd.fork_id = f.id AND rd.device_slug = ?))`,
        [user.id, user.id, device, device],
      )
    : await queryAll<ForkRow>(
        `${FORK_SELECT}
         WHERE f.id IN (SELECT fork_id FROM repo_maintainers WHERE user_id = ?)
           AND f.id IN (SELECT fork_id FROM repo_claims WHERE user_id = ? AND method = 'owner' AND status = 'approved' AND fork_id IS NOT NULL)`,
        [user.id, user.id],
      );
  const matches = rows.filter((f) => {
    const i = f.repo.indexOf('/');
    if (i < 1) return false;
    return f.repo.slice(0, i).toLowerCase() !== newOwner && f.repo.slice(i + 1).toLowerCase() === repoName;
  });
  return matches.length === 1 ? matches[0] : null;
}

/** A GitHub owner's account type, or null when there is no such owner. */
export async function githubOwnerType(owner: string): Promise<'User' | 'Organization' | null> {
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/users/${encodeURIComponent(owner)}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'iOSOnAnd-tracker/1.0', ...githubApiHeaders() },
    });
  } catch (e) {
    throw new HttpError(502, 'github unreachable', `could not look up @${owner} on GitHub (${e instanceof Error ? e.message : String(e)}); retry`);
  }
  if (res.status === 404) return null;
  if (res.status === 403 || res.status === 429) throw new HttpError(503, 'github rate limited', 'wait a minute and retry (the server can set GITHUB_TOKEN to raise the limit)');
  if (!res.ok) throw new HttpError(502, `github error ${res.status}`, 'retry in a bit');
  const body = (await res.json()) as { type?: string };
  return body.type === 'Organization' ? 'Organization' : 'User';
}

/** True when `login` is a public member of `org`, or a contributor to `repo`. */
export async function isOrgMemberOrContributor(org: string, repo: string, login: string): Promise<boolean> {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'iOSOnAnd-tracker/1.0', ...githubApiHeaders() };
  try {
    const m = await fetch(`https://api.github.com/orgs/${encodeURIComponent(org)}/public_members/${encodeURIComponent(login)}`, { headers });
    if (m.status === 204) return true;
    const [o, n] = repo.split('/');
    for (let page = 1; page <= 5; page++) {
      const c = await fetch(`https://api.github.com/repos/${encodeURIComponent(o)}/${encodeURIComponent(n)}/contributors?per_page=100&page=${page}`, { headers });
      if (!c.ok) break;
      const rows = (await c.json()) as Array<{ login?: string }>;
      if (rows.some((r) => (r.login ?? '').toLowerCase() === login.toLowerCase())) return true;
      if (rows.length < 100) break;
    }
  } catch (e) {
    throw new HttpError(502, 'github unreachable', `could not check @${login} in ${org} (${e instanceof Error ? e.message : String(e)}); retry`);
  }
  return false;
}

/**
 * How `user` may claim `repo`: 'owner' (approved at once) or 'proof-file' (an
 * organization's repo). 403 for anyone else; see the header.
 */
export async function claimPath(user: UserRow, repo: string): Promise<'owner' | 'proof-file' | 'review'> {
  if (ownsRepo(user, repo)) return 'owner';
  const owner = repo.split('/')[0];
  if (!user.github_login) {
    throw new HttpError(
      403,
      'link your GitHub account first',
      `a repo is claimed by its GitHub owner: link your GitHub account (node cli.mjs link, or your profile page); if you are @${owner}, the claim of ${repo} is then approved at once`,
    );
  }
  const type = await githubOwnerType(owner);
  if (type === 'Organization') return 'proof-file';
  if (type === null) throw new HttpError(404, 'no such GitHub owner', `GitHub has no user or organization @${owner}; check the repo name`);
  // Someone else's personal repo: a contributor joins its maintainers once a maintainer (or an admin) says yes.
  if (await isOrgMemberOrContributor(owner, repo, user.github_login)) return 'review';
  throw new HttpError(
    403,
    'not the repo owner',
    `${repo} belongs to @${owner} and @${user.github_login} has no commits in it: its owner, or a contributor (with a maintainer's yes), can claim it. If it is your repo under another account, link that account; a maintainer can also add you by your GitHub login`,
  );
}

/**
 * Add a maintainer to a repo (idempotent). forks.maintainer_user_id keeps the
 * first one, for older clients.
 */
export async function addRepoMaintainer(forkId: number, userId: number, addedBy: number | null): Promise<void> {
  const now = nowIso();
  await exec('INSERT OR IGNORE INTO repo_maintainers (fork_id, user_id, since, added_by) VALUES (?, ?, ?, ?)', [forkId, userId, now, addedBy]);
  await exec(
    'UPDATE forks SET maintainer_user_id = COALESCE(maintainer_user_id, ?), maintainer_since = COALESCE(maintainer_since, ?), updated = ? WHERE id = ?',
    [userId, now, now, forkId],
  );
}

/** forks.maintainer_user_id after a maintainer left: the longest-standing one still there, or none. */
async function resetFirstMaintainer(forkId: number): Promise<void> {
  const first = await queryFirst<{ user_id: number; since: string }>(
    'SELECT user_id, since FROM repo_maintainers WHERE fork_id = ? ORDER BY since, user_id LIMIT 1',
    [forkId],
  );
  await exec('UPDATE forks SET maintainer_user_id = ?, maintainer_since = ?, updated = ? WHERE id = ?', [first?.user_id ?? null, first?.since ?? null, nowIso(), forkId]);
}

/** Who may approve or reject a repo claim: an admin, or a maintainer of that repo. */
export async function canReviewRepoClaim(user: UserRow, claim: RepoClaimRow): Promise<boolean> {
  if (isAdmin(user)) return true;
  return !!claim.fork_id && (await isRepoMaintainer(user.id, claim.fork_id));
}

/**
 * Approve a pending claim (atomically: a claim is approved once). Adds the
 * claimant to the repo's maintainers (others stay), grants the device claim,
 * writes the changelog.
 */
export async function approveRepoClaim(claim: RepoClaimRow, actor: UserRow, method: string): Promise<{ claim: RepoClaimRow; fork: ForkRow }> {
  const fork = claim.fork_id ? await loadForkRow(claim.fork_id) : await findForkByRepo(claim.repo);
  if (!fork) throw new HttpError(409, 'repo no longer tracked', 'claim it again; an untracked repo needs a device');
  const now = nowIso();
  const gate = await queryFirst<{ id: number }>(
    "UPDATE repo_claims SET status = 'approved', method = ?, decided = ?, fork_id = ? WHERE id = ? AND status = 'pending' RETURNING id",
    [method, now, fork.id, claim.id],
  );
  if (!gate) throw new HttpError(409, 'claim not pending', 'it was approved, rejected or expired by another request');
  await exec('UPDATE forks SET device_slug = COALESCE(device_slug, ?), updated = ? WHERE id = ?', [claim.device_slug, now, fork.id]);
  await addRepoMaintainer(fork.id, claim.user_id, actor.id);
  const updated = await loadForkRow(fork.id);
  if (updated.device_slug !== fork.device_slug) await syncOwnSupport(updated);
  // Default main repo for new/unassigned devices; protect devices that already have a main repo.
  let deviceClaimId: number | null = null;
  let becameMain = false;
  if (updated.device_slug) {
    const dev = await queryFirst<{ main_fork_id: number | null }>('SELECT main_fork_id FROM devices WHERE slug = ?', [updated.device_slug]);
    if (dev && dev.main_fork_id == null) {
      await exec('UPDATE devices SET main_fork_id = ?, updated = ? WHERE slug = ?', [updated.id, now, updated.device_slug]);
      becameMain = true;
    }
    const isMainRepo = becameMain || dev?.main_fork_id === updated.id;
    // Only auto-approve device status rights when this repo IS the device's main repo (or an admin approved it).
    // Secondary/fork repos on a device that already has a main repo stay secondary and cannot overwrite device statuses.
    if (isMainRepo || isAdmin(actor)) {
      const dc = await queryFirst<{ id: number; status: string }>(
        "SELECT id, status FROM claims WHERE user_id = ? AND device_slug = ? AND status IN ('pending', 'approved')",
        [claim.user_id, updated.device_slug],
      );
      if (!dc) {
        const ins = await queryFirst<{ id: number }>(
          "INSERT INTO claims (user_id, device_slug, note, status, updated) VALUES (?, ?, ?, 'approved', ?) RETURNING id",
          [claim.user_id, updated.device_slug, `maintainer of ${updated.repo} (repo claim #${claim.id})`, now],
        );
        deviceClaimId = ins?.id ?? null;
      } else if (dc.status === 'pending') {
        await exec("UPDATE claims SET status = 'approved', updated = ? WHERE id = ?", [now, dc.id]);
        deviceClaimId = dc.id;
      }
    }
  }
  if (deviceClaimId) await exec('UPDATE repo_claims SET device_claim_id = ? WHERE id = ?', [deviceClaimId, claim.id]);
  // A tracked repo claimed for another phone (e.g. OneiOS for a second
  // Galaxy): list that phone on the repo and make the maintainer its
  // maintainer too (grantSupportedPhone: at once unless someone else has it).
  if (claim.device_slug && claim.device_slug !== updated.device_slug) {
    const listed = await queryFirst('SELECT 1 AS ok FROM repo_devices WHERE fork_id = ? AND device_slug = ?', [updated.id, claim.device_slug]);
    if (!listed) await setSupport(updated.id, claim.device_slug, 'claimed', null, `repo claim #${claim.id}`);
    const claimant = await queryFirst<UserRow>('SELECT * FROM users WHERE id = ?', [claim.user_id]);
    if (claimant) await grantSupportedPhone(claimant, updated, claim.device_slug);
  }
  const who = claim.github_login ? `@${claim.github_login}` : claim.display_name || `user#${claim.user_id}`;
  await appendChangelog(
    actorName(actor),
    `repo ${updated.repo} maintained by ${who} (${method}${updated.device_slug ? `; maintains ${updated.device_slug}` : ''})`,
  );
  return { claim: await loadRepoClaim(claim.id), fork: updated };
}

export async function rejectRepoClaim(claim: RepoClaimRow, actor: UserRow): Promise<RepoClaimRow> {
  const gate = await queryFirst<{ id: number }>(
    "UPDATE repo_claims SET status = 'rejected', decided = ? WHERE id = ? AND status = 'pending' RETURNING id",
    [nowIso(), claim.id],
  );
  if (!gate) throw new HttpError(409, `claim already ${claim.status}`, 'only pending claims can be rejected');
  if (claim.fork_created) await dropCreatedFork(claim.fork_id, claim.id);
  await appendChangelog(actorName(actor), `repo claim #${claim.id} rejected (${claim.repo})`);
  return loadRepoClaim(claim.id);
}

/**
 * Remove one maintainer from a repo; the others stay. Allowed: an admin, the
 * maintainer themselves (stepping down), or a maintainer whose GitHub login
 * owns the repo. The device claims their repo claim granted, and the phones
 * they added to the repo, go too, unless they maintain another repo of that
 * phone.
 */
export async function removeMaintainer(fork: ForkRow, actor: UserRow, targetUserId?: number): Promise<ForkRow> {
  const uid = targetUserId ?? (isAdmin(actor) && !(await isRepoMaintainer(actor.id, fork.id)) ? fork.maintainer_user_id : actor.id);
  if (uid == null || !(await isRepoMaintainer(uid, fork.id))) {
    throw new HttpError(404, 'not a maintainer', `that user does not maintain ${fork.repo}; GET /api/forks/${fork.id}/maintainers lists them`);
  }
  const owner = !!actor.github_login && actor.github_login.toLowerCase() === fork.repo.split('/')[0].toLowerCase() && (await isRepoMaintainer(actor.id, fork.id));
  if (!isAdmin(actor) && actor.id !== uid && !owner) {
    throw new HttpError(403, 'not allowed', "a maintainer steps down themselves; removing someone else takes an admin or the repo's GitHub owner");
  }
  await exec('DELETE FROM repo_maintainers WHERE fork_id = ? AND user_id = ?', [fork.id, uid]);
  await resetFirstMaintainer(fork.id);
  const granted = await queryAll<{ device_claim_id: number }>(
    "SELECT device_claim_id FROM repo_claims WHERE fork_id = ? AND user_id = ? AND status = 'approved' AND device_claim_id IS NOT NULL",
    [fork.id, uid],
  );
  for (const g of granted) {
    const dc = await queryFirst<{ device_slug: string }>('SELECT device_slug FROM claims WHERE id = ?', [g.device_claim_id]);
    if (!dc) continue;
    const other = await queryFirst(
      'SELECT 1 AS ok FROM repo_maintainers rm JOIN forks f ON f.id = rm.fork_id WHERE rm.user_id = ? AND f.device_slug = ? LIMIT 1',
      [uid, dc.device_slug],
    );
    if (!other) await exec('DELETE FROM claims WHERE id = ?', [g.device_claim_id]);
  }
  await exec("UPDATE repo_claims SET device_claim_id = NULL WHERE fork_id = ? AND user_id = ? AND status = 'approved'", [fork.id, uid]);
  // Phones they added to this repo themselves go too (the ones an admin
  // recorded follow the repo's maintainers anyway: MAINTAINERS_SQL).
  await exec('DELETE FROM claims WHERE user_id = ? AND note = ?', [uid, supportedPhoneNote(fork.repo)]);
  const who = await queryFirst<{ display_name: string; github_login: string | null }>('SELECT display_name, github_login FROM users WHERE id = ?', [uid]);
  await appendChangelog(actorName(actor), `repo ${fork.repo}: ${who?.github_login ? `@${who.github_login}` : who?.display_name ?? `user#${uid}`} no longer maintains it`);
  return loadForkRow(fork.id);
}

/** A device slug from a phone name: "Redmi Note 7" -> "redmi-note-7". */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(samsung\s+)?galaxy\s+|^google\s+/, '')
    .replace(/\+/g, '-plus')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/**
 * A phone the tracker does not list yet, added with the claim of the
 * porter's own repo ({name, model?, soc?}). 409 when a phone of that name or
 * slug exists (the hint names it). Only for a repo the claimer's GitHub login
 * owns (or an admin): the claim is then approved at once, so the new phone
 * never waits on a claim that may be rejected.
 */
export async function createPhoneForClaim(user: UserRow, repo: string, input: unknown): Promise<string> {
  const nd = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const name = String(nd.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (name.length < 3) throw new HttpError(400, 'phone name required', 'send new_device: {"name": "Redmi Note 7", "model": "lavender", "soc": "Snapdragon 660"}');
  if (!ownsRepo(user, repo) && !isAdmin(user)) {
    throw new HttpError(
      403,
      'a new phone needs your own repo',
      `a phone the tracker does not list is added with the claim of a repo your GitHub login owns; for ${repo}, pick a listed phone or ask an admin to add it`,
    );
  }
  const slug = slugFromName(name);
  if (!slug) throw new HttpError(400, 'bad phone name', 'use letters and digits, e.g. "Redmi Note 7"');
  const dup = await queryFirst<{ slug: string; name: string }>('SELECT slug, name FROM devices WHERE slug = ? OR name = ? COLLATE NOCASE', [slug, name]);
  if (dup) throw new HttpError(409, 'phone already listed', `${dup.name} is listed as ${dup.slug}: send {"device":"${dup.slug}"} instead`);
  const text = (k: string, max: number) => String(nd[k] ?? '').trim().slice(0, max);
  await exec(
    `INSERT INTO devices (slug, name, model, soc, repo_kind, status, best_result, notes, updated, base)
     VALUES (?, ?, ?, ?, 'fork', 'unknown', '', ?, ?, 'other')`,
    [slug, name, text('model', 60), text('soc', 80), `Added with the claim of ${repo}.`, nowIso().slice(0, 10)],
  );
  await appendChangelog(actorName(user), `device ${slug} (${name}) added with the claim of ${repo}`);
  return slug;
}

/** The note on a device claim made for a phone a repo maintainer added to their repo. */
export const supportedPhoneNote = (repo: string) => `maintainer of ${repo} (supported phone)`;

/**
 * A repo's maintainer added `device` to the repo ("claimed" support): make
 * them its maintainer too. Approved at once when nobody else maintains the
 * phone; otherwise a pending device claim for an admin, so adding a phone to
 * your repo cannot take a phone over from its maintainer.
 */
export async function grantSupportedPhone(
  user: UserRow,
  fork: ForkRow,
  device: string,
): Promise<{ status: 'approved' | 'pending'; claim_id: number | null; already?: boolean }> {
  if (await isMaintainer(user.id, device)) return { status: 'approved', claim_id: null, already: true };
  const mine = await queryFirst<{ id: number; status: 'approved' | 'pending' }>(
    "SELECT id, status FROM claims WHERE user_id = ? AND device_slug = ? AND status IN ('pending', 'approved')",
    [user.id, device],
  );
  if (mine) return { status: mine.status, claim_id: mine.id, already: true };
  const taken = await queryFirst(`SELECT 1 AS ok FROM (${MAINTAINERS_SQL}) WHERE device_slug = ? AND uid != ? LIMIT 1`, [device, user.id]);
  const status = taken ? 'pending' : 'approved';
  const ins = await queryFirst<{ id: number }>(
    'INSERT INTO claims (user_id, device_slug, note, status, updated) VALUES (?, ?, ?, ?, ?) RETURNING id',
    [user.id, device, supportedPhoneNote(fork.repo), status, nowIso()],
  );
  await appendChangelog(
    actorName(user),
    status === 'approved' ? `maintains ${device} (added it to ${fork.repo})` : `claims ${device} (added it to ${fork.repo}; another user maintains it, an admin decides)`,
  );
  return { status, claim_id: ins?.id ?? null };
}

/** Headers for the GitHub contents API (GITHUB_TOKEN raises its rate limit). */
export function githubApiHeaders(): Record<string, string> {
  const tok = env('GITHUB_TOKEN');
  return tok ? { authorization: `Bearer ${tok}` } : {};
}
