/**
 * "Apple services" on a phone's page: how Apple Account / Apple ID auth and
 * verification work (fully on device, one-off script / token import, requires
 * a Mac, external server / relay, signed-out only, or not supported), what
 * works signed out vs signed in, and project limitations (migration 0030).
 */
import { PrimaryAction } from "@/components/common";
import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, NativeSelect } from "@/components/Field";
import { LinkedText, SourceLink } from "@/components/SourceLink";
import { STATE_LABELS } from "@/components/StatusBadge";
import { useAction } from "@/components/useAction";
import {
  setAppleServices,
  type AppleAuthMethod,
  type AppleServices,
  type Device,
} from "@/lib/client";
import { cn, formatDate, relativeTime } from "@/lib/utils";

const AUTH_METHODS: Array<[AppleAuthMethod, string]> = [
  ["on-device", "Fully on device"],
  ["one-off-script", "One-off script / token import"],
  ["mac-required", "Requires a Mac"],
  ["server-helper", "External server / relay"],
  ["signed-out-only", "Signed-out only (no Apple ID auth)"],
  ["none", "Not supported"],
  ["other", "Other"],
  ["unknown", "Unknown"],
];

const SERVICE_AREAS: Array<[string, string]> = [
  ["apple-services", "Signed-out services"],
  ["apple-account", "Apple Account & downloads"],
];

const CHIP: Record<string, string> = {
  works: "border-works/40 bg-works-soft text-works-fg",
  "in-progress": "border-progress/40 bg-progress-soft text-progress-fg",
  broken: "border-broken/40 bg-broken-soft text-broken-fg",
};

function AppleServicesForm({
  deviceSlug,
  forkId,
  record,
  onDone,
}: {
  deviceSlug: string;
  forkId?: number | null;
  record: AppleServices | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [authMethod, setAuthMethod] = useState<AppleAuthMethod>(record?.auth_method ?? "signed-out-only");
  const [signedOut, setSignedOut] = useState((record?.signed_out ?? []).join(", "));
  const [signedIn, setSignedIn] = useState((record?.signed_in ?? []).join(", "));
  const [limitations, setLimitations] = useState(record?.limitations ?? "");
  const [detail, setDetail] = useState(record?.detail ?? "");
  const [source, setSource] = useState(record?.source ?? "");
  const [save, saving] = useAction(async () => {
    await setAppleServices(deviceSlug, {
      auth_method: authMethod,
      signed_out: signedOut.split(",").map((s) => s.trim()).filter(Boolean),
      signed_in: signedIn.split(",").map((s) => s.trim()).filter(Boolean),
      limitations: limitations.trim(),
      detail: detail.trim(),
      source: source.trim(),
    }, { forkId });
    toast.success("Apple services saved");
    await router.invalidate();
    onDone();
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    void save();
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
      <Field
        id="apple-auth-method"
        label="Apple ID auth / verification"
        hint="Does Apple ID auth run on device, or need a Mac, one-off script, or external server?"
      >
        <NativeSelect
          id="apple-auth-method"
          value={authMethod}
          onChange={(e) => setAuthMethod(e.target.value as AppleAuthMethod)}
        >
          {AUTH_METHODS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        id="apple-signed-out"
        label="Works signed out"
        hint="Comma-separated, e.g. App Store browsing, Weather, Apple Music browsing"
      >
        <Input
          id="apple-signed-out"
          value={signedOut}
          onChange={(e) => setSignedOut(e.target.value)}
          placeholder="App Store browsing, Weather, Apple Music browsing"
          maxLength={500}
        />
      </Field>
      <Field
        id="apple-signed-in"
        label="Works signed in"
        hint="Leave blank if Apple Account login, App Store downloads, or playback do not work"
      >
        <Input
          id="apple-signed-in"
          value={signedIn}
          onChange={(e) => setSignedIn(e.target.value)}
          placeholder="Apple Account sign-in, App Store downloads, iCloud"
          maxLength={500}
        />
      </Field>
      <Field id="apple-source" label="Source">
        <Input
          id="apple-source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="Commit, doc, issue or video link"
          maxLength={500}
        />
      </Field>
      <Field id="apple-limitations" label="Limitations" className="sm:col-span-2">
        <Textarea
          id="apple-limitations"
          value={limitations}
          onChange={(e) => setLimitations(e.target.value)}
          placeholder="e.g. Signed-out browsing works, but Apple Account login, App Store downloads, and Apple Music playback do not work yet."
          rows={2}
          maxLength={1000}
        />
      </Field>
      <Field id="apple-detail" label="Technical notes" className="sm:col-span-2">
        <Textarea
          id="apple-detail"
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder="Anisette / FairPlay / provisioning details, one-off script steps, or blockers"
          rows={2}
          maxLength={2000}
        />
      </Field>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving" : "Save"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function AppleServicesSection({ device, editable }: { device: Device; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const a = device.apple_services ?? null;
  const areaStates = SERVICE_AREAS.map(([slug, label]) => ({
    slug,
    label,
    state: device.statuses.find((s) => s.area_slug === slug)?.state,
  })).filter((x) => x.state && x.state !== "unknown");

  if (!a && !editable && !areaStates.length) return null;

  return (
    <section aria-labelledby="apple-services-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="apple-services-heading" className="text-base font-semibold">
          Apple services
        </h2>
        {editable && !editing ? (
          <PrimaryAction onClick={() => setEditing(true)}>{a ? "Change" : "Record it"}</PrimaryAction>
        ) : null}
      </div>
      {editing ? <AppleServicesForm deviceSlug={device.slug} forkId={device.result_fork_id} record={a} onDone={() => setEditing(false)} /> : null}

      <div className="flex flex-col gap-4 rounded-[14px] border bg-card p-4 text-card-foreground">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">Apple ID auth / verification</span>
            <span className="text-sm font-medium">{a ? a.auth_method_label : "Not recorded"}</span>
          </div>
          {areaStates.length ? (
            <div className="flex flex-wrap gap-1.5 sm:ml-auto">
              {areaStates.map((x) => (
                <span
                  key={x.slug}
                  className={cn(
                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
                    CHIP[x.state!],
                  )}
                >
                  {x.label}: {STATE_LABELS[x.state!]}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {a ? (
          <dl className="grid gap-3 border-t pt-3 text-sm sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">Works signed out</dt>
              <dd>
                {a.signed_out.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {a.signed_out.map((item) => (
                      <span key={item} className="inline-flex rounded-md border bg-muted/50 px-2 py-0.5 text-xs">
                        {item}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted-foreground">None recorded</span>
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">Works signed in (Apple Account)</dt>
              <dd>
                {a.signed_in.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {a.signed_in.map((item) => (
                      <span
                        key={item}
                        className="inline-flex rounded-md border border-works/40 bg-works-soft px-2 py-0.5 text-xs text-works-fg"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted-foreground">None yet</span>
                )}
              </dd>
            </div>
            {a.limitations ? (
              <div className="flex flex-col gap-1 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Limitations</dt>
                <dd className="break-words">
                  <LinkedText text={a.limitations} />
                </dd>
              </div>
            ) : null}
            {a.detail ? (
              <div className="flex flex-col gap-1 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Notes</dt>
                <dd className="break-words text-muted-foreground">
                  <LinkedText text={a.detail} />
                </dd>
              </div>
            ) : null}
            {a.source || a.updated ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:col-span-2">
                {a.source ? <SourceLink source={a.source} /> : null}
                {a.updated ? (
                  <time dateTime={a.updated} title={formatDate(a.updated)} suppressHydrationWarning>
                    Updated {relativeTime(a.updated)}
                  </time>
                ) : null}
              </div>
            ) : null}
          </dl>
        ) : null}
      </div>
    </section>
  );
}
