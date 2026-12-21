// /api/devices/$slug/apple-services — how Apple services and Apple ID
// auth/verification work on a phone (migration 0030).
// GET (public) -> {apple_services: AppleServices | null}.
// PUT {auth_method, signed_out?, signed_in?, limitations?, detail?, source?,
// os_version?} (the phone's maintainers or an admin; token scope status:write)
// -> {apple_services}. DELETE removes the record.

import { createFileRoute } from '@tanstack/react-router';
import { HttpError, json, readJson } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { queryFirst } from '@/lib/db';
import { deleteAppleServices, getAppleServices, setAppleServices } from '@/lib/appleServices';

async function handleGet({ params }: ApiCtx): Promise<Response> {
  const d = await queryFirst<{ slug: string }>('SELECT slug FROM devices WHERE slug = ?', [params.slug]);
  if (!d) throw new HttpError(404, 'unknown device', 'GET /api/devices?q= to search known devices');
  return json({ apple_services: await getAppleServices(params.slug) });
}

async function handlePut({ request, params }: ApiCtx): Promise<Response> {
  return json({ apple_services: await setAppleServices(request, params.slug, await readJson(request)) });
}

async function handleDelete({ request, params }: ApiCtx): Promise<Response> {
  await deleteAppleServices(request, params.slug);
  return json({ ok: true });
}

export const Route = createFileRoute('/api/devices/$slug/apple-services')({
  server: { handlers: apiHandlers({ GET: handleGet, PUT: handlePut, DELETE: handleDelete }) },
});
