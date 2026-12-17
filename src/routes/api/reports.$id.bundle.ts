// /api/reports/$id/bundle — GET the log bundle (admin only: an admin session,
// or an explicitly read-scoped API key whose owner is an admin). The bundle is
// private: it is never served by the public /media/<key> route, only here,
// streamed from R2 with its SHA-256 (of the stored gzip bytes) in the
// X-Bundle-SHA256 header.

import { createFileRoute } from '@tanstack/react-router';
import { HttpError, authInfo, canReadPrivateReports, requireAdmin } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { mediaBucket } from '@/lib/media';
import { bundleContentType, bundleFilename, loadReport } from '@/lib/reports';

function notFound(): Response {
  return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

async function handleGet({ request, params }: ApiCtx): Promise<Response> {
  await requireAdmin(request);
  if (!canReadPrivateReports(await authInfo(request))) throw new HttpError(403, 'token scope', 'needs read or all');
  const row = await loadReport(params.id);
  if (!row.bundle_key) return notFound();
  const bucket = mediaBucket();
  const meta = await bucket.head(row.bundle_key);
  if (!meta) return notFound();
  const obj = await bucket.get(row.bundle_key);
  if (!obj) return notFound();
  return new Response(obj.body, {
    status: 200,
    headers: {
      'content-type': bundleContentType(row.bundle_key),
      'content-length': String(meta.size),
      'x-bundle-sha256': row.bundle_sha256,
      'content-disposition': `attachment; filename="${bundleFilename(row.id, row.bundle_key)}"`,
      'cache-control': 'no-store',
    },
  });
}

export const Route = createFileRoute('/api/reports/$id/bundle')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
