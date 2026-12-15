// /api/telemetry/stats — the aggregates behind /reports and the admin reports
// panel. GET ?days=7|30|90 (default 30) ?device= (a phone group key: the
// tracked slug, recognized family or model without Android build) ?runtime= (release):
//   -> {stats: TelemetryStats}: totals (installs = distinct anonymous devices
//   across telemetry and attested reports, sessions, phones, average FPS,
//   faults, reports by state, release downloads), groups[] per phone and runtime, phones[] (installs,
//   sessions, reports, FPS avg/min, thermal peaks, faults per type), runtimes[] and apps[]
//   (distinct devices per version, sessions, FPS, faults), daily[] over the
//   range (sessions, new installs, reports by state) and downloads (the
//   OneiOS release download counts per release and per asset kind: APK,
//   runtime package, oneios-tool; from GitHub, cached 1 h in D1). Counts and
//   averages only. Admins also get top_failed[] (the most common
//   metrics.failed[].part, with how many devices and which phones).

import { phoneGroupKey } from '@/lib/reportLabels';
import { createFileRoute } from '@tanstack/react-router';
import { authInfo, isAdmin, json } from '@/lib/auth';
import { apiHandlers, type ApiCtx } from '@/lib/api';
import { STATS_DAYS, telemetryStats, type StatsDays } from '@/lib/telemetryStats';

async function handleGet({ request }: ApiCtx): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const d = Number(sp.get('days') || 30);
  const days: StatsDays = (STATS_DAYS as readonly number[]).includes(d) ? (d as StatsDays) : 30;
  const device = sp.get('device')?.trim().slice(0, 120) || null;
  const { user } = await authInfo(request);
  const admin = !!user && isAdmin(user);
  return json({ stats: await telemetryStats({ days, device: device ? phoneGroupKey(device) : null, runtime: sp.get('runtime')?.trim() ?? null, admin }) });
}

export const Route = createFileRoute('/api/telemetry/stats')({
  server: { handlers: apiHandlers({ GET: handleGet }) },
});
