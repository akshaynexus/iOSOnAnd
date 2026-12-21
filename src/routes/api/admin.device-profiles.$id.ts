// /api/admin/device-profiles/$id — strictly admin-only GET (full private
// profile_info, session_info, log_verification, device_fp, linked report/issue)
// and DELETE (removes submission + standalone R2 bundle).

import { createFileRoute } from '@tanstack/react-router';
import { actorName, json, requireAdmin } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { appendChangelog } from '@/lib/changelog';
import {
  deleteDeviceProfile,
  loadDeviceProfile,
  mapAdminDeviceProfileDetail,
} from '@/lib/deviceProfiles';

async function handleGet({ request, params }: ApiCtx): Promise<Response> {
  await requireAdmin(request);
  const row = await loadDeviceProfile(params.id);
  return json(
    { profile: mapAdminDeviceProfileDetail(row) },
    200,
    { 'cache-control': 'no-store' },
  );
}

async function handleDelete({ request, params }: ApiCtx): Promise<Response> {
  const admin = await requireAdmin(request);
  const row = await loadDeviceProfile(params.id);
  await deleteDeviceProfile(row);
  await appendChangelog(actorName(admin), `deleted private device profile #${row.id}`);
  return json({ deleted: row.id }, 200, { 'cache-control': 'no-store' });
}

export const Route = createFileRoute('/api/admin/device-profiles/$id')({
  server: { handlers: apiHandlers({ GET: handleGet, DELETE: handleDelete }) },
});
