import { HttpError, actorName, isAdmin, json, nowIso, oneOf, paged, pageParams, readJson, requireAdmin, requireUser, str } from '@/lib/auth';
import type { ApiCtx } from '@/lib/api';
import { appendChangelog } from '@/lib/changelog';
import { queryFirst } from '@/lib/db';
import { normalizeRepo } from '@/lib/forks';

const SELECT = `SELECT t.*, u.display_name, u.github_login, a.repo AS current_repo, b.repo AS replacement_repo
  FROM repo_takeovers t JOIN users u ON u.id = t.user_id
  JOIN forks a ON a.id = t.current_fork_id JOIN forks b ON b.id = t.replacement_fork_id`;

interface Takeover {
  id: number;
  user_id: number;
  device_slug: string;
  current_repo: string;
  replacement_repo: string;
}

async function load(id: number) {
  const row = await queryFirst<Takeover>(`${SELECT} WHERE t.id = ?`, [id]);
  if (!row) throw new HttpError(404, 'unknown takeover request', 'GET /api/takeovers lists your requests');
  return row;
}

export async function listTakeovers({ request }: ApiCtx) {
  const user = await requireUser(request);
  const q = new URL(request.url).searchParams;
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (!isAdmin(user) || q.get('user') === 'me') {
    conditions.push('t.user_id = ?');
    values.push(user.id);
  }
  if (q.get('status')) {
    conditions.push('t.status = ?');
    values.push(oneOf(['pending', 'approved', 'rejected', 'withdrawn'], q.get('status')!, 'status'));
  }
  if (q.get('device')) {
    conditions.push('t.device_slug = ?');
    values.push(q.get('device'));
  }
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const { rows, page } = await paged(`${SELECT} ${where} ORDER BY t.id DESC`,
    `SELECT COUNT(*) AS n FROM repo_takeovers t ${where}`, values, pageParams(q, 200, 500));
  return json({ takeovers: rows, ...page });
}

export async function requestTakeover({ request }: ApiCtx) {
  const user = await requireUser(request);
  const body = await readJson(request);
  const device = str(body, 'device', 64) || str(body, 'device_slug', 64);
  const repo = normalizeRepo(str(body, 'repo', 200));
  const note = str(body, 'note', 1000);
  const expected = str(body, 'current_fork_id', 15);
  if (body.current_fork_id !== undefined && !/^[1-9]\d*$/.test(expected)) {
    throw new HttpError(400, 'bad current_fork_id', 'use the current main repo id');
  }
  if (!device || !repo || !note) throw new HttpError(400, 'device, repo and note required', 'name your replacement repo and explain why it should be main');
  const now = nowIso();
  const row = await queryFirst<{ id: number }>(
    `INSERT INTO repo_takeovers (device_slug, current_fork_id, replacement_fork_id, user_id, note, created, updated)
     SELECT e.device_slug, e.current_fork_id, e.replacement_fork_id, e.user_id, ?, ?, ?
       FROM eligible_takeovers e JOIN forks f ON f.id = e.replacement_fork_id
      WHERE e.device_slug = ? AND e.user_id = ? AND f.repo = ? COLLATE NOCASE
        AND e.current_fork_id = COALESCE(?, e.current_fork_id)
     ON CONFLICT DO NOTHING RETURNING id`,
    [note, now, now, device, user.id, repo, expected ? Number(expected) : null],
  );
  if (!row) {
    const linked = await queryFirst(`SELECT 1 FROM repo_maintainers rm JOIN forks f ON f.id = rm.fork_id
        JOIN repo_devices rd ON rd.fork_id = f.id WHERE rm.user_id = ? AND f.repo = ? COLLATE NOCASE AND rd.device_slug = ?`,
      [user.id, repo, device]);
    if (!linked) throw new HttpError(403, 'maintain a linked replacement first', 'claim your repo and link it to this phone');
    throw new HttpError(409, 'takeover unavailable', 'check pending requests and confirm that the current main repo still has no maintainers');
  }
  const takeover = await load(row.id);
  await appendChangelog(actorName(user), `takeover #${row.id} requested for ${device}: ${takeover.current_repo} to ${takeover.replacement_repo}`);
  return json({ takeover }, 201);
}

export async function decideTakeover({ request, params }: ApiCtx, status: 'approved' | 'rejected' | 'withdrawn') {
  const withdraw = status === 'withdrawn';
  const user = withdraw ? await requireUser(request) : await requireAdmin(request);
  const t = await load(Number(params.id) || 0);
  if (withdraw && t.user_id !== user.id) throw new HttpError(403, 'not your request', 'only the requester can withdraw');
  // The trigger changes the main fork in this same transaction. Check current
  // eligibility in the UPDATE, so concurrent approvals cannot replace a new main.
  const updated = await queryFirst(
    `UPDATE repo_takeovers SET status = ?, updated = ?, reviewed_by = ?
      WHERE id = ? AND status = 'pending'
        AND (? <> 'approved' OR EXISTS (
          SELECT 1 FROM eligible_takeovers e WHERE e.device_slug = repo_takeovers.device_slug
            AND e.current_fork_id = repo_takeovers.current_fork_id AND e.replacement_fork_id = repo_takeovers.replacement_fork_id
            AND e.user_id = repo_takeovers.user_id))
      RETURNING id`, [status, nowIso(), withdraw ? null : user.id, t.id, status]);
  if (!updated) throw new HttpError(409, 'request is no longer pending or eligible', 'refresh the queue and check the main repo, support link and maintainers');
  await appendChangelog(actorName(user), `takeover #${t.id} ${status} for ${t.device_slug}: ${t.current_repo} to ${t.replacement_repo}`);
  return json({ takeover: await load(t.id) });
}
