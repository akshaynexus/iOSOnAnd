// GET /api/admin/device-profiles/$id/bundle — strictly admin-only download of
// the private redacted ZIP bundle from R2 with X-Bundle-SHA256 verification.

import { createFileRoute } from '@tanstack/react-router';
import { requireAdmin } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { mediaBucket } from '@/lib/media';
import { bundleContentType } from '@/lib/reports';
import { loadDeviceProfile } from '@/lib/deviceProfiles';

function notFound(): Response {
  return new Response('not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function handleGet({ request, params }: ApiCtx): Promise<Response> {
  await requireAdmin(request);
  const row = await loadDeviceProfile(params.id);
  if (!row.bundle_key) return notFound();
  const bucket = mediaBucket();
  const meta = await bucket.head(row.bundle_key);
  if (!meta) return notFound();
  const obj = await bucket.get(row.bundle_key);
  if (!obj) return notFound();
  const ext = row.bundle_key.endsWith('.zip') ? 'zip' : 'gz';
  return new Response(obj.body, {
    status: 200,
    headers: {
      'content-type': bundleContentType(row.bundle_key),
      'content-length': String(meta.size),
      'x-bundle-sha256': row.bundle_sha256,
      'content-disposition': `attachment; filename="device-profile-${row.id}.${ext}"`,
      'cache-control': 'no-store',
    },
  });
}

export const Route = createFileRoute('/api/admin/device-profiles/$id/bundle')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
