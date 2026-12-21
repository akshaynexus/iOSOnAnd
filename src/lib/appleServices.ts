// src/lib/appleServices.ts — how a phone handles Apple services and Apple ID
// auth/verification (migration 0030, table apple_services): whether auth runs
// fully on device, needs a one-off script/token import, requires a Mac, uses
// an external server/relay, or only supports signed-out browsing, plus what
// works signed out vs signed in and exact limitations. One row per phone,
// written by its maintainers or an admin (requireDeviceEditor).

import { exec, queryFirst, queryInChunks } from '@/lib/db';
import { HttpError, actorName, nowIso, oneOf, requireDeviceEditor, str, validSlug } from '@/lib/auth';
import { appendChangelog } from '@/lib/changelog';

export const APPLE_AUTH_METHODS = [
  'on-device',
  'one-off-script',
  'mac-required',
  'server-helper',
  'signed-out-only',
  'none',
  'other',
  'unknown',
] as const;
export type AppleAuthMethod = (typeof APPLE_AUTH_METHODS)[number];

export const APPLE_AUTH_LABELS: Record<AppleAuthMethod, string> = {
  'on-device': 'Fully on device',
  'one-off-script': 'One-off script / token import',
  'mac-required': 'Requires a Mac',
  'server-helper': 'External server / relay',
  'signed-out-only': 'Signed-out only (no Apple ID auth)',
  none: 'Not supported',
  other: 'Other',
  unknown: 'Unknown',
};

export interface AppleServices {
  device_slug: string;
  auth_method: AppleAuthMethod;
  auth_method_label: string;
  signed_out: string[];
  signed_in: string[];
  limitations: string;
  detail: string;
  source: string;
  os_version: string;
  who: string;
  updated: string;
}

type Row = Omit<AppleServices, 'signed_out' | 'signed_in' | 'auth_method_label'> & {
  signed_out: string;
  signed_in: string;
};

function parseList(raw: unknown, field: string): string[] {
  const arr = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  const out = arr
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .slice(0, 30);
  for (const item of out) {
    if (item.length > 80) throw new HttpError(400, `bad ${field}`, `each item in ${field} is limited to 80 characters`);
  }
  return out;
}

export function mapAppleServices(r: Row): AppleServices {
  const auth_method = (APPLE_AUTH_METHODS as readonly string[]).includes(r.auth_method)
    ? (r.auth_method as AppleAuthMethod)
    : 'unknown';
  return {
    ...r,
    auth_method,
    auth_method_label: APPLE_AUTH_LABELS[auth_method],
    signed_out: r.signed_out ? r.signed_out.split(',').map((s) => s.trim()).filter(Boolean) : [],
    signed_in: r.signed_in ? r.signed_in.split(',').map((s) => s.trim()).filter(Boolean) : [],
  };
}

export const APPLE_SERVICES_COLS =
  'device_slug, auth_method, signed_out, signed_in, limitations, detail, source, os_version, who, updated';
export type AppleServicesRow = Row;

export async function getAppleServices(slug: string): Promise<AppleServices | null> {
  const r = await queryFirst<Row>(`SELECT ${APPLE_SERVICES_COLS} FROM apple_services WHERE device_slug = ?`, [slug]);
  return r ? mapAppleServices(r) : null;
}

/** Records for several devices at once, keyed by device slug. */
export async function appleServicesBySlug(slugs: string[]): Promise<Map<string, AppleServices>> {
  const out = new Map<string, AppleServices>();
  if (!slugs.length) return out;
  const rows = await queryInChunks<Row>(`SELECT ${APPLE_SERVICES_COLS} FROM apple_services WHERE device_slug`, '', slugs);
  for (const r of rows) out.set(r.device_slug, mapAppleServices(r));
  return out;
}

/**
 * PUT: set the Apple services record {auth_method, signed_out?, signed_in?,
 * limitations?, detail?, source?, os_version?}. Fields not sent keep their
 * current values.
 */
export async function setAppleServices(req: Request, slug: string, body: Record<string, any>): Promise<AppleServices> {
  if (!validSlug(slug) || !(await queryFirst('SELECT slug FROM devices WHERE slug = ?', [slug]))) {
    throw new HttpError(404, 'unknown device', 'GET /api/devices?q= to search known devices');
  }
  const user = await requireDeviceEditor(req, slug);
  const cur = await getAppleServices(slug);
  const has = (k: string) => body[k] !== undefined;
  if (!cur && !has('auth_method')) {
    throw new HttpError(
      400,
      'auth_method required',
      `send {"auth_method": one of ${APPLE_AUTH_METHODS.join(', ')}} plus signed_out, signed_in, limitations, detail, source`,
    );
  }
  const signedOut = has('signed_out') ? parseList(body.signed_out, 'signed_out') : cur?.signed_out ?? [];
  const signedIn = has('signed_in') ? parseList(body.signed_in, 'signed_in') : cur?.signed_in ?? [];
  const next = {
    auth_method: has('auth_method') ? oneOf(APPLE_AUTH_METHODS, str(body, 'auth_method', 32), 'auth_method') : cur!.auth_method,
    limitations: has('limitations') ? str(body, 'limitations', 1000) : cur?.limitations ?? '',
    detail: has('detail') ? str(body, 'detail', 2000) : cur?.detail ?? '',
    source: has('source') ? str(body, 'source', 500) : cur?.source ?? '',
    os_version: has('os_version') || has('version') ? str(body, has('os_version') ? 'os_version' : 'version', 64) : cur?.os_version ?? '',
  };
  await exec(
    `INSERT INTO apple_services (device_slug, auth_method, signed_out, signed_in, limitations, detail, source, os_version, who, user_id, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(device_slug) DO UPDATE SET
       auth_method = excluded.auth_method,
       signed_out = excluded.signed_out,
       signed_in = excluded.signed_in,
       limitations = excluded.limitations,
       detail = excluded.detail,
       source = excluded.source,
       os_version = excluded.os_version,
       who = excluded.who,
       user_id = excluded.user_id,
       updated = excluded.updated`,
    [
      slug,
      next.auth_method,
      signedOut.join(', '),
      signedIn.join(', '),
      next.limitations,
      next.detail,
      next.source,
      next.os_version,
      actorName(user),
      user.id ?? null,
      nowIso(),
    ],
  );
  await appendChangelog(actorName(user), `apple services ${slug}: ${APPLE_AUTH_LABELS[next.auth_method]}`);
  return (await getAppleServices(slug))!;
}

/** DELETE the Apple services record. */
export async function deleteAppleServices(req: Request, slug: string): Promise<void> {
  const user = await requireDeviceEditor(req, slug);
  if (!(await getAppleServices(slug))) {
    throw new HttpError(404, 'no apple services record', `PUT /api/devices/${slug}/apple-services to add one`);
  }
  await exec('DELETE FROM apple_services WHERE device_slug = ?', [slug]);
  await appendChangelog(actorName(user), `apple services ${slug}: record removed`);
}
