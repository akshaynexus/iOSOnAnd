// src/lib/status.ts — the one device_status upsert both status routes use.
// Order of checks: 401 anonymous, 404 unknown device, 403 not an editor of
// that device (or a token without status:write), 404 unknown area, 400 area
// not applicable (an area with scope 'oneios' on a device whose base is not
// 'oneios'), 400 bad state / field.
//
// A status is about one system (`os`: ios, the default, which also covers
// iPadOS; macos; tvos), with the version the evidence was seen on
// (`os_version`, alias `version`). Every write adds a status_history row with
// the state before and after, and a changelog line. The device's version field
// for that system (ios_version, macos_version, tvos_version) is filled from
// `os_version` when it is empty or names an older version (newerVersion).

import { requireResultEditor, summaryWrite } from '@/lib/results';
import { queryBatch, queryFirst, type BatchQuery } from '@/lib/db';
import { HttpError, OSES, OS_LABELS, OS_VERSION_FIELD, STATES, actorName, nowIso, oneOf, str, validSlug, type Os } from '@/lib/auth';
import { appendChangelog } from '@/lib/changelog';
import type { DeviceStatus } from '@/lib/types';
import { newerVersion } from '@/lib/version';

/** The system a request names: ios (default; ipados and iphoneos count as ios), macos or tvos. */
export function osOf(raw: string | null | undefined): Os {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v || v === 'ipados' || v === 'iphoneos') return 'ios';
  return oneOf(OSES, v, 'os');
}

export async function upsertStatus(
  req: Request,
  device: string,
  area: string,
  body: Record<string, any>,
): Promise<DeviceStatus> {
  if (!validSlug(device)) throw new HttpError(404, 'unknown device', 'GET /api/devices?q= to search known devices');
  const { user, device: report, forkId } = await requireResultEditor(req, device, body);
  const a = validSlug(area) ? await queryFirst<{ scope: string }>('SELECT scope FROM areas WHERE slug = ?', [area]) : null;
  if (!a) throw new HttpError(404, 'unknown area', 'GET /api/areas for the valid area slugs');
  if (a.scope === 'oneios' && report.base !== 'oneios') {
    throw new HttpError(400, 'area not applicable', `${area} only applies to OneiOS-based ports`);
  }
  const state = oneOf(STATES, str(body, 'state', 32) || str(body, 'status', 32), 'state');
  const detail = str(body, 'detail', 2000);
  const source = str(body, 'source', 500);
  const os = osOf(str(body, 'os', 16));
  const osVersion = str(body, 'os_version', 64) || str(body, 'version', 64);
  const now = nowIso();
  const writes: BatchQuery[] = [
    {
      sql: `INSERT INTO status_history (device_slug, fork_id, area_slug, os, os_version, old_state, state, detail, source, who, user_id, created)
            SELECT ?, ?, ?, ?, COALESCE(NULLIF(?, ''), prev.os_version, ''), prev.state, ?, ?, ?, ?, ?, ?
            FROM (SELECT 1) LEFT JOIN device_status prev
              ON prev.device_slug = ? AND prev.fork_id IS ? AND prev.area_slug = ? AND prev.os = ? RETURNING id`,
      params: [device, forkId, area, os, osVersion, state, detail, source, actorName(user), user.id, now, device, forkId, area, os],
    },
    {
      sql: `INSERT INTO device_status (device_slug, fork_id, area_slug, os, os_version, state, detail, source, updated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT DO UPDATE SET state = excluded.state, detail = excluded.detail, source = excluded.source,
              os_version = COALESCE(NULLIF(excluded.os_version, ''), device_status.os_version), updated = excluded.updated
            RETURNING *`,
      params: [device, forkId, area, os, osVersion, state, detail, source, now],
    },
  ];
  const field = OS_VERSION_FIELD[os];
  if (osVersion && newerVersion(osVersion, report[field] ?? '')) {
    writes.push(summaryWrite(device, forkId, { [field]: osVersion }, now));
  }
  const [[hist], [row]] = await queryBatch(writes) as [[{ id: number }], [DeviceStatus]];
  const tag = os === 'ios' ? (osVersion ? `[${osVersion}] ` : '') : `[${osVersion || OS_LABELS[os]}] `;
  await appendChangelog(actorName(user), `status ${device}/${area} -> ${state}${detail || tag ? `: ${tag}${detail.slice(0, 200)}` : ''}${report.result_repo ? ' [' + report.result_repo + ']' : ''}`);
  // history_id: link photos to this change (POST /api/media history_id, CLI status-set --photo).
  return { ...row, history_id: hist?.id };
}
