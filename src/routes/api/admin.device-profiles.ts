// GET /api/admin/device-profiles — strictly admin-only list of private OneOS
// device profile and session submissions, with filtering by q, form_factor,
// base, soc, boot_verified, kind, and report_id.

import { createFileRoute } from '@tanstack/react-router';
import { queryAll } from '@/lib/db';
import { HttpError, json, oneOf, paged, pageParams, requireAdmin } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { PROFILE_FORM_FACTORS, PROFILE_KINDS } from '@/lib/deviceProfileVerify';
import {
  DEVICE_PROFILES_SELECT,
  mapAdminDeviceProfileSummary,
  type DeviceProfileRow,
} from '@/lib/deviceProfiles';
import { modelLabel } from '@/lib/reportLabels';
import { resolveCatalogNames } from '@/lib/modelLookup';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  await requireAdmin(request);
  const sp = new URL(request.url).searchParams;
  const page = pageParams(sp, 50, 200);

  const where: string[] = [];
  const vals: unknown[] = [];

  const q = sp.get('q')?.trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      `(p.device_model LIKE ? ESCAPE '\\' OR p.device_slug LIKE ? ESCAPE '\\' OR p.matched_base LIKE ? ESCAPE '\\' OR p.soc LIKE ? ESCAPE '\\' OR p.runtime_version LIKE ? ESCAPE '\\' OR p.app_version LIKE ? ESCAPE '\\' OR p.profile_info LIKE ? ESCAPE '\\' OR CAST(p.id AS TEXT) = ? OR CAST(p.report_id AS TEXT) = ?)`,
    );
    const idToken = q.replace(/^#/, '');
    vals.push(like, like, like, like, like, like, like, idToken, idToken);
  }

  const formFactor = sp.get('form_factor')?.trim();
  if (formFactor) {
    oneOf(PROFILE_FORM_FACTORS, formFactor, 'form_factor');
    where.push('p.form_factor = ?');
    vals.push(formFactor);
  }

  const base = sp.get('base')?.trim();
  if (base) {
    where.push('LOWER(p.matched_base) = LOWER(?)');
    vals.push(base);
  }

  const soc = sp.get('soc')?.trim();
  if (soc) {
    const like = `%${soc.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("p.soc LIKE ? ESCAPE '\\'");
    vals.push(like);
  }

  const bootVerified = sp.get('boot_verified')?.trim();
  if (bootVerified) {
    if (bootVerified === '1' || bootVerified === 'true') where.push('p.boot_verified = 1');
    else if (bootVerified === '0' || bootVerified === 'false') where.push('p.boot_verified = 0');
    else throw new HttpError(400, 'bad boot_verified', 'boot_verified must be 1, 0, true, or false');
  }

  const kind = sp.get('kind')?.trim();
  if (kind) {
    oneOf(PROFILE_KINDS, kind, 'kind');
    where.push('p.kind = ?');
    vals.push(kind);
  }

  const reportId = sp.get('report_id')?.trim();
  if (reportId) {
    if (!/^\d{1,15}$/.test(reportId)) throw new HttpError(400, 'bad report_id', 'report_id must be numeric');
    where.push('p.report_id = ?');
    vals.push(Number(reportId));
  }

  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ rows, page: info }, bases, socs] = await Promise.all([
    paged<DeviceProfileRow>(
      `${DEVICE_PROFILES_SELECT} ${w} ORDER BY p.id DESC`,
      `SELECT COUNT(*) AS n FROM device_profile_submissions p ${w}`,
      vals,
      page,
    ),
    queryAll<{ v: string }>("SELECT DISTINCT matched_base AS v FROM device_profile_submissions WHERE matched_base != '' ORDER BY matched_base"),
    queryAll<{ v: string }>("SELECT DISTINCT soc AS v FROM device_profile_submissions WHERE soc != '' ORDER BY soc"),
  ]);

  const catalogNames = await resolveCatalogNames(rows.filter((r) => !r.device_name && r.device_model).map((r) => r.device_model));
  return json(
    {
      profiles: rows.map((r) =>
        mapAdminDeviceProfileSummary(r.device_name ? r : { ...r, device_name: catalogNames.get(modelLabel(r.device_model)) ?? null }),
      ),
      filter_options: {
        form_factors: [...PROFILE_FORM_FACTORS],
        kinds: [...PROFILE_KINDS],
        bases: bases.map((b) => b.v),
        socs: socs.map((s) => s.v),
      },
      ...info,
    },
    200,
    { 'cache-control': 'no-store' },
  );
}

export const Route = createFileRoute('/api/admin/device-profiles')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
