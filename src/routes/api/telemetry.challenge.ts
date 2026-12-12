// Public forks solve this rate-limited challenge before their telemetry-only POST.
import { createFileRoute } from '@tanstack/react-router';
import { json } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { clientIp, hit } from '@/lib/ratelimit';
import { issueReportChallenge } from '@/lib/reports';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  await hit('auth', `telemetry-challenge:${clientIp(request)}`);
  return json(await issueReportChallenge('public-telemetry'), 200, { 'cache-control': 'no-store' });
}

export const Route = createFileRoute('/api/telemetry/challenge')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
