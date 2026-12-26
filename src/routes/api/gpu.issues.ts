// /api/gpu/issues — every phone's known GPU issues (public), to find who hit
// the same symptom and how they fixed it: ?kind= (white-widgets, black-ui,
// gpu-fault, out-of-memory, artifacts, slow, crash, other) ?state= (open,
// workaround, fixed) ?device= ?q= (words in the title, cause, fix, detail)
// -> {issues}, newest first (at most 500).

import { createFileRoute } from '@tanstack/react-router';
import { resultDevice, resultSelector } from '@/lib/results';
import { HttpError, json } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { listGpuIssues } from '@/lib/gpuAccel';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const g = (k: string) => sp.get(k)?.trim().slice(0, 100) || undefined;
  const device = g('device');
  if (resultSelector(request) && !device) throw new HttpError(400, 'device required', 'select a device with the repo');
  const forkId = device ? (await resultDevice(request, device)).result_fork_id : undefined;
  return json({ issues: await listGpuIssues({ forkId, kind: g('kind'), state: g('state'), device, q: g('q') }) });
}

export const Route = createFileRoute('/api/gpu/issues')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
