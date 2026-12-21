// /admin/profiles/$id — strictly admin-only full private inspector for one
// OneOS device profile & session submission: log verification checklist,
// warnings, copyable Rust host_device.rs Device struct starter, full private
// profile_info & session_info, bundle download, and delete.
import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/components/auth";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/common";
import { ListRows, Loading } from "@/components/Shimmer";
import { toastError, useAction } from "@/components/useAction";
import {
  deleteAdminDeviceProfile,
  getAdminDeviceProfile,
  type AdminDeviceProfileDetail,
} from "@/lib/client";
import { generateRustDeviceStarter } from "@/lib/deviceProfileVerify";
import { seo } from "@/lib/seo";
import { cn, formatDate, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/admin_/profiles_/$id")({
  head: ({ params }) => seo({ title: `Device profile #${params.id}: iOSOnAnd`, noindex: true }),
  component: AdminProfileDetailPage,
});

function CheckRow({ ok, label, detail }: { ok: boolean; label: string; detail?: string | null }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2 text-sm">
      <div className="flex items-center gap-2">
        {ok ? (
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-works" />
        ) : (
          <XCircle aria-hidden className="size-4 shrink-0 text-broken" />
        )}
        <span className="font-medium">{label}</span>
      </div>
      <span className="font-mono text-xs text-right text-muted-foreground [overflow-wrap:anywhere]">
        {detail ?? (ok ? "Yes" : "No")}
      </span>
    </li>
  );
}

function fmtVal(v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number" || typeof v === "string") return String(v);
  return JSON.stringify(v);
}

function AdminProfileDetailPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [profile, setProfile] = useState<AdminDeviceProfileDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!user?.is_admin) return;
    let alive = true;
    setLoading(true);
    setNotFound(false);
    getAdminDeviceProfile(id)
      .then((res) => {
        if (alive) setProfile(res.profile);
      })
      .catch((err) => {
        if (!alive) return;
        if (err?.status === 404) setNotFound(true);
        else toastError(err);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, user?.is_admin]);

  const [runDelete, deleting] = useAction(async () => {
    await deleteAdminDeviceProfile(id);
    toast.success(`Deleted device profile #${id}`);
    void navigate({ to: "/admin/profiles", search: {} });
  });

  const rustStarter = useMemo(() => {
    if (!profile) return "";
    return generateRustDeviceStarter(profile.profile_info, {
      device_model: profile.device_model,
      device_slug: profile.device_slug,
      boot_verified: profile.boot_verified,
    });
  }, [profile]);

  if (authLoading || loading) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Device profile #{id}</h1>
        <Loading label="Loading device profile">
          <ListRows rows={6} />
        </Loading>
      </div>
    );
  }

  if (!user?.is_admin) {
    return (
      <div className="flex max-w-xl flex-col gap-3 rounded-[14px] border bg-card p-6">
        <div className="flex items-center gap-2 text-destructive">
          <ShieldAlert aria-hidden className="size-5" />
          <h1 className="text-xl font-semibold">Admin access required</h1>
        </div>
        <p className="text-sm text-muted-foreground">Private OneOS device profiles and session logs are restricted to tracker admins.</p>
        <Link to={user ? "/profile" : "/login"} className="w-fit text-sm font-medium underline underline-offset-4">
          {user ? "Back to profile" : "Sign in"}
        </Link>
      </div>
    );
  }

  if (notFound || !profile) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Device profile not found</h1>
        <Link to="/admin/profiles" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          All device profiles
        </Link>
      </div>
    );
  }

  const ver = profile.log_verification;
  const pinfo = profile.profile_info;
  const sinfo = profile.session_info;
  const checks = sinfo.device_checks ?? {};
  const redactionEntries = Object.entries(profile.redactions);

  const profileFields: Array<[string, unknown]> = [
    ["Device", pinfo.device],
    ["Takeover", pinfo.takeover],
    ["Engine", pinfo.engine],
    ["Metal", pinfo.metal],
    ["Form factor", pinfo.form_factor],
    ["Base", pinfo.base],
    ["Base matched by", pinfo.base_by],
    ["Manufacturer", pinfo.manufacturer],
    ["Brand", pinfo.brand],
    ["Model", pinfo.model],
    ["Codename", pinfo.codename],
    ["Board", pinfo.board],
    ["Android hardware", pinfo.android_hardware],
    ["SoC", pinfo.soc],
    ["Platform", pinfo.platform],
    ["RAM (MiB)", pinfo.ram_mib],
    ["udmabuf", pinfo.udmabuf],
    ["ISA", pinfo.isa],
    ["Vulkan version", pinfo.vulkan_version],
    ["Vulkan level", pinfo.vulkan_level],
    ["GPU probe", pinfo.gpu_probe],
    ["Backlight", pinfo.backlight],
    ["Wi-Fi", pinfo.wifi],
  ];

  const sessionFields: Array<[string, unknown]> = [
    ["Staged", sinfo.staged],
    ["Runtime label", sinfo.runtime_label],
    ["Image label", sinfo.image_label],
    ["Image kernel", sinfo.image_kernel],
    ["Runtime kernel", sinfo.runtime_kernel],
    ["Android kernel", sinfo.android_kernel],
    ["Android release", sinfo.android_release],
    ["Android API", sinfo.android_api],
    ["Session ABI", sinfo.session_abi],
    ["Engine", sinfo.engine],
    ["Last return", sinfo.last_return],
    ["GPU result", sinfo.gpu_result],
  ];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <Link to="/admin/profiles" className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">
          <ArrowLeft aria-hidden className="size-4" />
          Device profiles
        </Link>
      </nav>

      <header className="flex flex-col gap-4 rounded-[14px] border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Profile #{profile.id}</h1>
              <span
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-xs font-medium",
                  profile.boot_verified
                    ? "border-works/40 bg-works-soft text-works-fg"
                    : "border-broken/40 bg-broken-soft text-broken-fg",
                )}
              >
                {profile.boot_verified ? <CheckCircle2 aria-hidden className="size-3.5" /> : <AlertTriangle aria-hidden className="size-3.5" />}
                {profile.boot_verified ? "Boot verified" : "Boot unverified"}
              </span>
              <span className="rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-xs">{profile.kind}</span>
              {profile.form_factor ? (
                <span className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground">{profile.form_factor}</span>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">
              {profile.device_name || profile.device_model || "Unknown device"}
              {profile.matched_base ? ` · base ${profile.matched_base}` : ""}
              {profile.soc ? ` · ${profile.soc}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {profile.report_id ? (
              <Link
                to="/reports/$id"
                params={{ id: String(profile.report_id) }}
                className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted"
              >
                Report #{profile.report_id}
              </Link>
            ) : null}
            {profile.report_issue_url ? (
              <a
                href={profile.report_issue_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted"
              >
                Issue #{profile.report_issue_number}
                <ExternalLink aria-hidden className="size-3.5" />
              </a>
            ) : null}
            {profile.has_bundle ? (
              <a
                href={`/api/admin/device-profiles/${profile.id}/bundle`}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-muted"
              >
                <Download aria-hidden className="size-3.5" />
                Download ZIP ({Math.max(1, Math.ceil(profile.bundle_bytes / 1024))} KB)
              </a>
            ) : null}
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button variant="destructive" size="sm" disabled={deleting} onClick={() => void runDelete()}>
                  Confirm delete
                </Button>
                <Button variant="outline" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 aria-hidden className="size-3.5" />
                Delete
              </Button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <dt className="text-xs text-muted-foreground">Tracker phone</dt>
            <dd className="[overflow-wrap:anywhere]">
              {profile.device_slug ? (
                <Link to="/device/$slug" params={{ slug: profile.device_slug }} className="underline-offset-4 hover:underline">
                  {profile.device_name || profile.device_slug}
                </Link>
              ) : (
                "Unmatched"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">App version</dt>
            <dd className="font-mono [overflow-wrap:anywhere]">{profile.app_version || "–"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Runtime</dt>
            <dd className="font-mono [overflow-wrap:anywhere]">{profile.runtime_version || "–"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Engine</dt>
            <dd className="font-mono [overflow-wrap:anywhere]">{profile.runtime_engine || "–"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Device FP</dt>
            <dd className="font-mono text-xs [overflow-wrap:anywhere]">{profile.device_fp || "–"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Submitted</dt>
            <dd>
              <time dateTime={profile.created_at} title={formatDate(profile.created_at)} suppressHydrationWarning>
                {relativeTime(profile.created_at)}
              </time>
            </dd>
          </div>
        </dl>
      </header>

      {ver.warnings.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-[14px] border border-in-progress/40 bg-in-progress-soft/60 p-4 text-in-progress-fg">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <AlertTriangle aria-hidden className="size-4" />
            <h2>Verification warnings</h2>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {ver.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-3 rounded-[14px] border bg-card p-4">
          <h2 className="text-sm font-semibold">Log verification</h2>
          <ul className="divide-y">
            <CheckRow ok={ver.has_redaction_manifest} label="redaction-manifest.txt present" />
            <CheckRow ok={ver.has_session_log} label="xnuhost-session.log present" />
            <CheckRow
              ok={ver.boot_verified}
              label="iOS boot proven in session log"
              detail={ver.boot_markers.length ? ver.boot_markers.join(", ") : "no boot markers"}
            />
            <CheckRow ok={ver.returned_cleanly} label="Returned cleanly" />
            <CheckRow ok={Boolean(ver.runtime_version)} label="Log runtime version" detail={ver.runtime_version || "none"} />
            <CheckRow ok={Boolean(ver.runtime_engine)} label="Log runtime engine" detail={ver.runtime_engine || "none"} />
            <CheckRow
              ok={Boolean(ver.device_mode_from_log) && ver.device_mode_from_log?.toLowerCase() !== "none"}
              label="Device mode from log"
              detail={ver.device_mode_from_log || "none"}
            />
          </ul>
          {ver.host_line ? (
            <div className="rounded-md border bg-muted/40 p-2.5">
              <div className="text-xs font-medium text-muted-foreground">Host line</div>
              <code className="mt-1 block font-mono text-xs break-all">{ver.host_line}</code>
            </div>
          ) : null}
          {ver.log_files.length > 0 ? (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-muted-foreground">
                ZIP members ({ver.log_files.length})
              </summary>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {ver.log_files.map((f) => (
                  <li key={f} className="rounded border bg-muted/40 px-2 py-0.5 font-mono">
                    {f}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        <section className="flex min-w-0 flex-col gap-3 rounded-[14px] border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Rust host_device.rs starter</h2>
            <CopyButton text={rustStarter} label="Copy Rust" />
          </div>
          <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
            <code>{rustStarter}</code>
          </pre>
        </section>
      </div>

      <section className="flex min-w-0 flex-col gap-4 rounded-[14px] border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Host profile</h2>
          <CopyButton text={JSON.stringify(pinfo, null, 2)} label="Copy JSON" />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
          {profileFields.map(([label, val]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-mono text-xs [overflow-wrap:anywhere]">{fmtVal(val)}</dd>
            </div>
          ))}
        </dl>
        {(["panels", "touch", "display_modes", "safe_defaults"] as const).map((k) => {
          const arr = pinfo[k];
          if (!Array.isArray(arr) || arr.length === 0) return null;
          return (
            <div key={k} className="flex flex-col gap-1.5 border-t pt-3">
              <h3 className="text-xs font-medium text-muted-foreground">{k} ({arr.length})</h3>
              <ul className="space-y-1 font-mono text-xs">
                {arr.map((item, i) => (
                  <li key={i} className="rounded-md border bg-muted/30 px-2.5 py-1.5 break-all">
                    {typeof item === "string" ? item : JSON.stringify(item)}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {pinfo.raw_host_info ? (
          <details className="border-t pt-3 text-xs">
            <summary className="cursor-pointer font-medium">raw_host_info</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono whitespace-pre-wrap break-all">
              {pinfo.raw_host_info}
            </pre>
          </details>
        ) : null}
      </section>

      <section className="flex min-w-0 flex-col gap-4 rounded-[14px] border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Session info</h2>
          <CopyButton text={JSON.stringify(sinfo, null, 2)} label="Copy JSON" />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
          {sessionFields.map(([label, val]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-mono text-xs [overflow-wrap:anywhere]">{fmtVal(val)}</dd>
            </div>
          ))}
        </dl>
        {Object.keys(checks).length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <h3 className="text-xs font-medium text-muted-foreground">Client device checks</h3>
            <div className="flex flex-wrap gap-2">
              {(["boot", "display", "touch", "return"] as const).map((k) =>
                checks[k] !== undefined ? (
                  <span key={k} className="rounded-md border bg-muted/40 px-2.5 py-1 font-mono text-xs">
                    {k}: {fmtVal(checks[k])}
                  </span>
                ) : null,
              )}
            </div>
          </div>
        ) : null}
        {Array.isArray(sinfo.active_switches) && sinfo.active_switches.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <h3 className="text-xs font-medium text-muted-foreground">Active switches</h3>
            <ul className="flex flex-wrap gap-1.5">
              {sinfo.active_switches.map((sw) => (
                <li key={sw} className="rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-xs break-all">
                  {sw}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <footer className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
        {profile.bundle_sha256 ? <span>Bundle SHA-256: <code className="font-mono">{profile.bundle_sha256}</code></span> : null}
        {profile.key_prefix ? <span>Key: <code className="font-mono">{profile.key_prefix}</code></span> : null}
        {redactionEntries.length > 0 ? (
          <span>Redactions: {redactionEntries.map(([k, n]) => `${k}: ${n}`).join(", ")}</span>
        ) : null}
      </footer>
    </div>
  );
}
