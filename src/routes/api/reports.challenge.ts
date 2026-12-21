// /api/reports/challenge — GET a signed single-use SHA-256 PoW challenge for
// POST /api/reports (solved on-device by `oneios-tool serve log-bundle` or
// `report-attest` to prevent automated spam and fake reports).

import { createFileRoute } from '@tanstack/react-router';
import { authInfo, json, requireUser } from '@/lib/auth';
import { canFileUpgrade } from '@/lib/upgradeReport';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { issueReportChallenge } from '@/lib/reports';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  await requireUser(request);
  const challenge = await issueReportChallenge();
  return json({ ...challenge, upgrade_failure: canFileUpgrade(await authInfo(request)) });
}

export const Route = createFileRoute('/api/reports/challenge')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
