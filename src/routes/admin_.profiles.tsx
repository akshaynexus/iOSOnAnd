// /admin/profiles — strictly admin-only list of private OneOS host profiles
// and session submissions, filterable by query, kind, form factor, base, SoC,
// and server-side boot verification.
import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, AlertTriangle, Download, Search, ShieldAlert } from "lucide-react";
import { useAuth } from "@/components/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/Field";
import { ListRows, Loading } from "@/components/Shimmer";
import { toastError } from "@/components/useAction";
import {
  listAdminDeviceProfiles,
  type AdminDeviceProfilesResponse,
} from "@/lib/client";
import { seo } from "@/lib/seo";
import { cn, formatDate, relativeTime } from "@/lib/utils";

interface ProfileSearch {
  q?: string;
  kind?: string;
  form_factor?: string;
  base?: string;
  soc?: string;
  boot_verified?: string;
  report_id?: string;
}

const cleanStr = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export const Route = createFileRoute("/admin_/profiles")({
  validateSearch: (s: Record<string, unknown>): ProfileSearch => ({
    ...(cleanStr(s.q) ? { q: cleanStr(s.q) } : {}),
    ...(cleanStr(s.kind) ? { kind: cleanStr(s.kind) } : {}),
    ...(cleanStr(s.form_factor) ? { form_factor: cleanStr(s.form_factor) } : {}),
    ...(cleanStr(s.base) ? { base: cleanStr(s.base) } : {}),
    ...(cleanStr(s.soc) ? { soc: cleanStr(s.soc) } : {}),
    ...(cleanStr(s.boot_verified) ? { boot_verified: cleanStr(s.boot_verified) } : {}),
    ...(cleanStr(s.report_id) ? { report_id: cleanStr(s.report_id) } : {}),
  }),
  head: () => seo({ title: "Device profiles: iOSOnAnd", noindex: true }),
  component: AdminProfilesPage,
});

function BootBadge({ verified }: { verified: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-xs font-medium",
        verified
          ? "border-works/40 bg-works-soft text-works-fg"
          : "border-broken/40 bg-broken-soft text-broken-fg",
      )}
    >
      {verified ? <CheckCircle2 aria-hidden className="size-3.5" /> : <AlertTriangle aria-hidden className="size-3.5" />}
      {verified ? "Boot verified" : "Unverified"}
    </span>
  );
}

function AdminProfilesPage() {
  const { user, loading: authLoading } = useAuth();
  const search = Route.useSearch();
  const navigate = useNavigate();

  const [qInput, setQInput] = useState(search.q ?? "");
  const [data, setData] = useState<AdminDeviceProfilesResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setQInput(search.q ?? "");
  }, [search.q]);

  const setFilter = useCallback(
    (patch: Partial<ProfileSearch>) => {
      void navigate({
        to: "/admin/profiles",
        search: {
          ...search,
          ...patch,
        },
        replace: true,
      });
    },
    [navigate, search],
  );

  useEffect(() => {
    if (!user?.is_admin) return;
    let alive = true;
    setLoading(true);
    listAdminDeviceProfiles({
      q: search.q,
      kind: search.kind,
      form_factor: search.form_factor,
      base: search.base,
      soc: search.soc,
      boot_verified: search.boot_verified,
      report_id: search.report_id,
      limit: 100,
    })
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((err) => {
        if (alive) toastError(err);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [user?.is_admin, search.q, search.kind, search.form_factor, search.base, search.soc, search.boot_verified, search.report_id]);

  if (authLoading) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold tracking-tight">Device profiles</h1>
        <Loading label="Loading device profiles">
          <ListRows rows={5} />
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
        <div className="pt-1">
          <Link to={user ? "/profile" : "/login"} className="text-sm font-medium underline underline-offset-4">
            {user ? "Back to profile" : "Sign in"}
          </Link>
        </div>
      </div>
    );
  }

  const options = data?.filter_options;
  const profiles = data?.profiles ?? [];
  const hasFilters = Boolean(search.q || search.kind || search.form_factor || search.base || search.soc || search.boot_verified || search.report_id);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
            <Link to="/profile" search={{ tab: "admin" }} className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">
              <ArrowLeft aria-hidden className="size-4" />
              Admin
            </Link>
          </nav>
          <h1 className="text-2xl font-semibold tracking-tight">Device profiles</h1>
        </div>
        {data ? (
          <p className="text-sm text-muted-foreground tabular-nums">
            {data.total} {data.total === 1 ? "submission" : "submissions"}
          </p>
        ) : null}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setFilter({ q: qInput.trim() || undefined });
        }}
        className="grid gap-3 rounded-[14px] border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="relative sm:col-span-2">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Model, codename, SoC, #id..."
            aria-label="Search device profiles"
            className="pl-9"
          />
        </div>
        <NativeSelect
          aria-label="Submission kind"
          value={search.kind ?? ""}
          onChange={(e) => setFilter({ kind: e.target.value || undefined })}
        >
          <option value="">All kinds</option>
          {(options?.kinds ?? ["session_profile", "device_test", "bug_report"]).map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Form factor"
          value={search.form_factor ?? ""}
          onChange={(e) => setFilter({ form_factor: e.target.value || undefined })}
        >
          <option value="">All form factors</option>
          {(options?.form_factors ?? ["slab", "fold-book", "fold-flip"]).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Matched base"
          value={search.base ?? ""}
          onChange={(e) => setFilter({ base: e.target.value || undefined })}
        >
          <option value="">All bases</option>
          {(options?.bases ?? []).map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Boot verification"
          value={search.boot_verified ?? ""}
          onChange={(e) => setFilter({ boot_verified: e.target.value || undefined })}
        >
          <option value="">Any boot status</option>
          <option value="1">Boot verified</option>
          <option value="0">Unverified</option>
        </NativeSelect>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
          <NativeSelect
            aria-label="SoC"
            value={search.soc ?? ""}
            onChange={(e) => setFilter({ soc: e.target.value || undefined })}
            className="sm:max-w-xs"
          >
            <option value="">All SoCs</option>
            {(options?.socs ?? []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </NativeSelect>
          <Button type="submit" variant="secondary" size="sm">
            Search
          </Button>
          {hasFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setQInput("");
                void navigate({ to: "/admin/profiles", search: {}, replace: true });
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      </form>

      {loading && !data ? (
        <Loading label="Loading device profiles">
          <ListRows rows={5} />
        </Loading>
      ) : profiles.length === 0 ? (
        <div className="rounded-[14px] border bg-card p-8 text-center text-sm text-muted-foreground">
          No device profile submissions match these filters.
        </div>
      ) : (
        <div className="overflow-hidden rounded-[14px] border bg-card">
          <ul className="divide-y">
            {profiles.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/admin/profiles/$id"
                      params={{ id: String(p.id) }}
                      className="font-semibold underline-offset-4 hover:underline"
                    >
                      #{p.id} · {p.device_name || p.device_model || p.device_slug || "Unknown device"}
                    </Link>
                    <BootBadge verified={p.boot_verified} />
                    <span className="rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-xs">{p.kind}</span>
                    {p.form_factor ? (
                      <span className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground">{p.form_factor}</span>
                    ) : null}
                    {p.warnings_count > 0 ? (
                      <span className="rounded-md border border-in-progress/40 bg-in-progress-soft px-2 py-0.5 text-xs font-medium text-in-progress-fg">
                        {p.warnings_count} {p.warnings_count === 1 ? "warning" : "warnings"}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Model: <span className="font-mono text-foreground">{p.device_model || "–"}</span></span>
                    <span>Base: <span className="font-mono text-foreground">{p.matched_base || "none"}</span></span>
                    {p.soc ? <span>SoC: <span className="font-mono text-foreground">{p.soc}</span></span> : null}
                    <span>Runtime: <span className="font-mono text-foreground">{p.runtime_version || "–"}</span></span>
                    {p.runtime_engine ? <span>Engine: <span className="font-mono text-foreground">{p.runtime_engine}</span></span> : null}
                    {p.report_id ? (
                      <Link
                        to="/reports/$id"
                        params={{ id: String(p.report_id) }}
                        className="font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        Report #{p.report_id}
                      </Link>
                    ) : null}
                    <time dateTime={p.created_at} title={formatDate(p.created_at)} suppressHydrationWarning>
                      {relativeTime(p.created_at)}
                    </time>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {p.has_bundle ? (
                    <a
                      href={`/api/admin/device-profiles/${p.id}/bundle`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
                    >
                      <Download aria-hidden className="size-3.5" />
                      ZIP
                    </a>
                  ) : null}
                  <Link
                    to="/admin/profiles/$id"
                    params={{ id: String(p.id) }}
                    className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-muted"
                  >
                    Inspect
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
