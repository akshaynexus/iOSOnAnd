// Resolve the report once, before reading or changing any of its evidence.
// A stale repo link must fail closed, never fall back to today's main.
import { HttpError, canEditDevice, isAdmin, requireUser, str, validSlug } from './auth';
import { queryFirst, type BatchQuery } from './db';
import { isRepoMaintainer, normalizeRepo } from './forks';
import type { Device } from './types';

type Selector = Record<string, unknown>;
export type ResultDevice = Device & { result_fork_id: number | null; result_repo: string | null };

export function resultSelector(request: Request, body: Selector = {}) {
  const q = new URL(request.url).searchParams;
  const names: unknown[] = q.getAll('repo');
  const ids: unknown[] = q.getAll('fork_id');
  if (body.repo !== undefined) names.push(body.repo);
  if (body.fork_id !== undefined) ids.push(body.fork_id);
  if (names.length + ids.length > 1) throw new HttpError(400, 'ambiguous repo', 'send one repo or fork_id');
  if (names.length) {
    const repo = normalizeRepo(str({ repo: names[0] }, 'repo', 200));
    if (!repo) throw new HttpError(400, 'bad repo', 'use OWNER/REPO');
    return { column: 'result_repo', value: repo };
  }
  if (ids.length) {
    const id = str({ id: ids[0] }, 'id', 15);
    if (!/^[1-9]\d*$/.test(id)) throw new HttpError(400, 'bad fork_id', 'use a positive repo id');
    return { column: 'result_fork_id', value: Number(id) };
  }
  return null;
}

export async function resultDevice(request: Request, slug: string, body?: Selector): Promise<ResultDevice> {
  return findResult(slug, resultSelector(request, body));
}

async function findResult(slug: string, target: ReturnType<typeof resultSelector>): Promise<ResultDevice> {
  const row = validSlug(slug) && await queryFirst<ResultDevice>(
    target ? `SELECT * FROM device_results WHERE slug = ? AND ${target.column} = ? COLLATE NOCASE`
      : 'SELECT * FROM main_devices WHERE slug = ?',
    target ? [slug, target.value] : [slug],
  );
  if (!row) throw new HttpError(404, target ? 'repo not linked to device' : 'unknown device', 'check the device and its supported_by repos');
  return row;
}

export async function requireResultEditor(request: Request, slug: string, body?: Selector) {
  return checkEditor(request, slug, resultSelector(request, body));
}

// A media upload obtains its report from the linked evidence. Query parameters
// and multipart fields must never override that report's access check.
export async function requireEvidenceEditor(request: Request, slug: string, id: number | null) {
  const res = await checkEditor(request, slug, id == null ? null : { column: 'result_fork_id', value: id });
  if (res.forkId !== id) throw new HttpError(409, 'report changed', 'choose evidence for a linked repo');
}

async function checkEditor(request: Request, slug: string, target: ReturnType<typeof resultSelector>) {
  const user = await requireUser(request);
  const device = await findResult(slug, target);
  const forkId = device.result_fork_id;
  const main = forkId === device.main_fork_id;
  if (!isAdmin(user) && !(main ? await canEditDevice(user, slug) : forkId && await isRepoMaintainer(user.id, forkId))) {
    throw new HttpError(403, main ? `not a maintainer of ${slug}` : 'repo maintainer required',
      main ? `claim this device: POST /api/claims {"device":"${slug}"} or select your linked repo with ?repo=OWNER/REPO` : 'only maintainers of this repo or admins can edit these results');
  }
  return { user, device, forkId, main };
}

export type ResultField = 'status' | 'best_result' | 'notes' | 'ios_version' | 'macos_version' | 'tvos_version';
export const RESULT_FIELDS: ResultField[] = ['status', 'best_result', 'notes', 'ios_version', 'macos_version', 'tvos_version'];

/** Only allow the six result fields here. Hardware and the selection stay on the phone. */
export function summaryWrite(slug: string, forkId: number | null, patch: Partial<Record<ResultField, string>>, now: string): BatchQuery {
  const fields = RESULT_FIELDS.filter(k => patch[k] !== undefined);
  const values = fields.map(k => patch[k]);
  if (forkId == null) return {
    sql: `UPDATE devices SET ${fields.map(k => k + ' = ?').join(', ')}, updated = ? WHERE slug = ? AND main_fork_id IS NULL`,
    params: [...values, now, slug],
  };
  return {
    sql: `INSERT INTO repo_results (device_slug, fork_id, updated, ${fields.join(', ')})
          VALUES (?, ?, ?, ${fields.map(() => '?').join(', ')})
          ON CONFLICT(device_slug, fork_id) DO UPDATE SET updated = excluded.updated, ${fields.map(k => k + ' = excluded.' + k).join(', ')}`,
    params: [slug, forkId, now, ...values],
  };
}
