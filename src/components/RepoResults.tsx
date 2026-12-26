import { useState } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useAction } from "@/components/useAction";
import { STATE_LABELS } from "@/components/StatusBadge";
import { STATES, setResultSummary, type Device } from "@/lib/client";

export function RepoResults({ device }: { device: Device }) {
  const navigate = useNavigate({ from: "/device/$slug" });
  const links = device.supported_by ?? [];
  const current = device.result_repo ?? "";
  if (!links.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <label htmlFor="result-repo" className="text-sm font-medium">Results for</label>
      <NativeSelect
        id="result-repo"
        className="max-w-full flex-1 sm:max-w-lg"
        value={current}
        onChange={(e) => {
          const repo = e.target.value;
          void navigate({ search: repo && repo !== device.main_repo ? { repo } : {}, resetScroll: false });
        }}
      >
        {!device.main_repo ? <option value="">Phone only</option> : null}
        {links.map(s => (
          <option key={s.repo} value={s.repo}>
            {s.repo}{s.is_main ? " (main)" : ""} — {STATE_LABELS[s.status ?? "unknown"]}{s.works || s.in_progress || s.broken ? ` · ${s.works} working` : ""}
          </option>
        ))}
      </NativeSelect>
      {current && current !== device.main_repo ? (
        <Link to="/device/$slug" params={{ slug: device.slug }} search={{}} resetScroll={false} className="text-sm underline underline-offset-4">
          {device.main_repo ? "Back to main" : "Phone results"}
        </Link>
      ) : null}
    </div>
  );
}

const summaryFields = ["status", "best_result", "notes", "ios_version", "macos_version", "tvos_version"] as const;

export function EditResult({ device }: { device: Device }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [save, busy] = useAction(async (form: FormData) => {
    const patch = Object.fromEntries(summaryFields.flatMap(key => {
      const value = String(form.get(key) ?? "").trim();
      return value === (device[key] ?? "") ? [] : [[key, value]];
    }));
    if (Object.keys(patch).length) {
      await setResultSummary(device.slug, patch, { forkId: device.result_fork_id });
      await router.invalidate();
      toast.success("Summary updated");
    }
    setOpen(false);
  });
  if (!open) return <Button variant="outline" size="sm" className="self-start" onClick={() => setOpen(true)}>Edit summary</Button>;
  return (
    <form className="grid gap-3 rounded-lg border p-4" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
      <h2 className="text-sm font-medium break-all">{device.result_repo ?? device.name}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="repo-state" label="Overall status">
          <NativeSelect id="repo-state" name="status" defaultValue={device.status}>
            {STATES.map(s => <option value={s} key={s}>{STATE_LABELS[s]}</option>)}
          </NativeSelect>
        </Field>
        {([["ios_version", "iOS"], ["macos_version", "macOS"], ["tvos_version", "tvOS"]] as const).map(([name, os]) => (
          <Field key={name} id={name} label={os + " version"}>
            <Input id={name} name={name} defaultValue={device[name] ?? ""} maxLength={64} />
          </Field>
        ))}
      </div>
      <Field id="repo-best" label="Best result">
        <Textarea id="repo-best" name="best_result" defaultValue={device.best_result ?? ""} maxLength={2000} />
      </Field>
      <Field id="repo-notes" label="Notes">
        <Textarea id="repo-notes" name="notes" defaultValue={device.notes ?? ""} maxLength={4000} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>Save summary</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}
