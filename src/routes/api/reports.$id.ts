// /api/reports/$id — GET one report (public, no bundle). If the GitHub issue
// was created and its state was last synced more than ~10 minutes ago, the
// issue is fetched (with the server token when set) and the row updated:
// closed + state_reason completed -> 'completed' (the reported -> fixed
// signal); a failed fetch leaves the row as it is. -> {report}. settings is
// [] unless the caller is an admin (the full metrics are admin-only too).

import { createFileRoute } from '@tanstack/react-router';
import { authInfo, isAdmin, json } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { excerpt } from '@/lib/reportscan';
import { loadReport, mapReportDetail, syncReportIssue } from '@/lib/reports';
import { modelLabel } from '@/lib/reportLabels';
import { resolveCatalogNames } from '@/lib/modelLookup';

async function handleGet({ request, params }: ApiCtx): Promise<Response> {
  const row = await syncReportIssue(await loadReport(params.id));
  const resolved =
    !row.device_name && row.device_model
      ? { ...row, device_name: (await resolveCatalogNames([row.device_model])).get(modelLabel(row.device_model)) ?? null }
      : row;
  const { user } = await authInfo(request);
  const admin = !!user && isAdmin(user);
  const report = mapReportDetail(resolved, (t) => excerpt(t), admin);
  // The app switch lines are admin-only on reads (the reporter gets them back from POST).
  if (!admin) report.settings = [];
  return json({ report });
}

export const Route = createFileRoute('/api/reports/$id')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
