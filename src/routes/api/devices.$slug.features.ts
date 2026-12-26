// /api/devices/$slug/features — a phone's other notable features (what the
// checklist does not list, or uncommon hardware that works). GET (public)
// -> {features}; POST {name, state?, detail?, source?, os?} (the phone's
// maintainers or an admin; a token needs status:write) -> {feature}, 201.

import { createFileRoute } from '@tanstack/react-router';
import { json, readJson } from '@/lib/auth';
import { resultDevice } from '@/lib/results';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { addFeature, listFeatures } from '@/lib/features';

async function handleGet({ request, params }: ApiCtx): Promise<Response> {
  const d = await resultDevice(request, params.slug);
  return json({ features: await listFeatures(params.slug, d.result_fork_id) });
}

async function handlePost({ request, params }: ApiCtx): Promise<Response> {
  return json({ feature: await addFeature(request, params.slug, await readJson(request)) }, 201);
}

export const Route = createFileRoute('/api/devices/$slug/features')({
  server: { handlers: apiHandlers({ GET: handleGet, POST: handlePost }) },
});
