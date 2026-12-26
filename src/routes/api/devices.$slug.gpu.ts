// /api/devices/$slug/gpu — how the phone's GPU acceleration works and how fast
// (migration 0018). GET (public) -> {gpu: {gpu, gpu_family, gpu_driver,
// accel, issues}} where accel is the record or null and issues the known GPU issues. PUT {method, stack?, fps_low?,
// fps_high? | fps: "40-58", fps_note?, repos?, detail?, source?, os_version?}
// (the phone's maintainers or an admin; a token needs status:write) ->
// {accel}. DELETE removes the record.

import { createFileRoute } from '@tanstack/react-router';
import { json, readJson } from '@/lib/auth';
import { resultDevice } from '@/lib/results';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { deleteGpuAccel, getGpuAccel, listGpuIssues, setGpuAccel } from '@/lib/gpuAccel';
import { gpuInfo } from '@/lib/gpu';

async function handleGet({ request, params }: ApiCtx): Promise<Response> {
  const d = await resultDevice(request, params.slug);
  const [accel, issues] = await Promise.all([getGpuAccel(params.slug, d.result_fork_id), listGpuIssues({ device: params.slug, forkId: d.result_fork_id })]);
  return json({ gpu: { ...gpuInfo(d), accel, issues } });
}

async function handlePut({ request, params }: ApiCtx): Promise<Response> {
  return json({ accel: await setGpuAccel(request, params.slug, await readJson(request)) });
}

async function handleDelete({ request, params }: ApiCtx): Promise<Response> {
  await deleteGpuAccel(request, params.slug);
  return json({ ok: true });
}

export const Route = createFileRoute('/api/devices/$slug/gpu')({
  server: { handlers: apiHandlers({ GET: handleGet, PUT: handlePut, DELETE: handleDelete }) },
});
