// This view mounts only for signed-in admins on the Sessions tab of /reports.
// Fetch private data with the browser session, outside the public SSR loader.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { TelemetryCard } from "@/components/ReportTelemetry";
import { FailedPartsChart, Pager, type GroupSelection } from "@/components/ReportsDashboard";
import { getTelemetryStats, listTelemetry, type TelemetrySession, type TelemetryStats } from "@/lib/client";
import { phoneReportLabel, runtimeEngineLabel, runtimeLabel } from "@/lib/reportLabels";
import { formatDate, relativeTime } from "@/lib/utils";

const PAGE = 20;

export default function AdminSessions({ device, runtime }: GroupSelection) {
  const [offset, setOffset] = useState(0);
  const [stats, setStats] = useState<TelemetryStats | null>(null);
  const [page, setPage] = useState<{ sessions: TelemetrySession[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    getTelemetryStats({ device, runtime })
      .then((r) => live && setStats(r.stats))
      .catch(() => live && setStats(null));
    return () => { live = false; };
  }, [device, runtime]);
  useEffect(() => {
    let live = true;
    setPage(null);
    setFailed(false);
    listTelemetry({ device, runtime, limit: PAGE, offset })
      .then((r) => live && setPage(r))
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [device, runtime, offset]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {stats && <FailedPartsChart stats={stats} />}
      {failed ? <p role="alert">Could not load sessions.</p> :
        !page ? <p role="status">Loading sessions…</p> :
        page.sessions.length ? <SessionList sessions={page.sessions} /> : <p>No sessions recorded.</p>}
      {page && <Pager offset={offset} total={page.total} limit={PAGE} what="sessions" onOffset={setOffset} />}
    </div>
  );
}

/** Keep the raw build and session settings in the admin-only details. */
function SessionList({ sessions }: { sessions: TelemetrySession[] }) {
  const [expanded, setExpanded] = useState<number | null>(null);
  return (
    <ul className="min-w-0 divide-y rounded-xl border">
      {sessions.map((s) => {
        const m = s.metrics;
        const f = m?.faults;
        const faults = (f?.panics ?? 0) + (f?.kernel_faults ?? 0) + (f?.host_faults ?? 0) + (f?.jetsam ?? 0) + (f?.crashes ?? 0);
        const samples = (m?.fps?.samples?.length ?? 0) + (m?.temp?.samples?.length ?? 0) + (m?.battery?.samples?.length ?? 0);
        const open = expanded === s.id;
        return (
          <li key={s.id} className="min-w-0 space-y-3 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
                <div className="font-semibold">
                  {s.device_slug ? <Link to="/device/$slug" params={{ slug: s.device_slug }} className="hover:underline">{phoneReportLabel(s)}</Link> : phoneReportLabel(s)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {runtimeLabel(s.runtime_version)} · {runtimeEngineLabel(m?.runtime_engine)} · <time dateTime={s.created_at} title={formatDate(s.created_at)}>{relativeTime(s.created_at)}</time>
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
                {m?.fps?.avg != null && <span className="font-semibold">{m.fps.avg} avg FPS</span>}
                {m?.fps?.max != null && <span>{m.fps.max} high FPS</span>}
                {m?.fps?.min != null && <span>{m.fps.min} min FPS</span>}
                {m?.temp?.soc_max_c != null && <span>{m.temp.soc_max_c} °C</span>}
                {f && <span>{faults} {faults === 1 ? "fault" : "faults"}</span>}
                {m?.duration_s != null && <span>{Math.round(m.duration_s / 60)} min</span>}
              </div>
              <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setExpanded(open ? null : s.id)}>
                {open ? "Hide" : "Details"} #{s.id}
              </Button>
            </div>
            {open && (
              <>
                <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {s.device_model || phoneReportLabel(s)} · {s.runtime_version || "Version unrecorded"} · App {s.app_version || "unknown"} · {samples} samples
                </div>
                <TelemetryCard metrics={m} />
                {s.settings?.length ? (
                  <details>
                    <summary className="cursor-pointer">Session settings</summary>
                    <pre className="mt-1 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{s.settings.join("\n")}</pre>
                  </details>
                ) : null}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
