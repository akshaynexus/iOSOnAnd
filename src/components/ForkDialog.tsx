import { PrimaryAction } from "@/components/common";
import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, NativeSelect } from "@/components/Field";
import { useAuth } from "@/components/auth";
import { useAction } from "@/components/useAction";
import { MODE_LABELS } from "@/components/repoInfo";
import { FORK_MODES, VERIFIED, addFork, updateFork, type Fork, type ForkInput, type ForkMode, type Verified } from "@/lib/client";

function isDefaultGithubUrl(url: string, repo: string): boolean {
  const u = url.trim();
  if (!u) return true;
  const m = /^https?:\/\/(?:www\.)?github\.com\/([^?#]+?)(?:\/|\.git)?$/i.exec(u);
  return !!m && m[1].toLowerCase() === repo.toLowerCase();
}

/** Add a fork to a device, or edit one (`fork` given). Editors and repo maintainers only. */
export function ForkDialog({
  deviceSlug,
  fork,
  onSaved,
}: {
  deviceSlug?: string | null;
  fork?: Fork;
  onSaved?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const { user, isAdmin, canManageRepo, refresh } = useAuth();
  const editing = !!fork;
  const canRename = editing && (isAdmin || (!!user?.github_login && canManageRepo(fork.repo)));
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState(fork?.repo ?? "");
  const [branch, setBranch] = useState(fork?.branch ?? "");
  const [url, setUrl] = useState(fork?.url ?? "");
  const [bestResult, setBestResult] = useState(fork?.best_result ?? "");
  const [verified, setVerified] = useState<Verified>(fork?.verified ?? "fork-claim");
  const [mode, setMode] = useState<ForkMode>((FORK_MODES.includes(fork?.mode as ForkMode) ? (fork?.mode as ForkMode) : "native"));
  const [notes, setNotes] = useState(fork?.notes ?? "");
  const idp = fork ? `fork-${fork.id}` : `fork-new-${deviceSlug ?? "none"}`;

  function handleOpenChange(next: boolean) {
    if (next && fork) {
      setRepo(fork.repo);
      setBranch(fork.branch ?? "");
      setUrl(fork.url ?? "");
      setBestResult(fork.best_result ?? "");
      setVerified(fork.verified ?? "fork-claim");
      setMode(FORK_MODES.includes(fork.mode as ForkMode) ? (fork.mode as ForkMode) : "native");
      setNotes(fork.notes ?? "");
    }
    setOpen(next);
  }

  const [save, saving] = useAction(async () => {
    if (fork) {
      const trimmedRepo = repo.trim();
      const repoChanged = canRename && trimmedRepo !== "" && trimmedRepo !== fork.repo;
      const trimmedUrl = url.trim();
      const autoUpdateUrl =
        repoChanged &&
        trimmedUrl.toLowerCase() === (fork.url ?? "").trim().toLowerCase() &&
        isDefaultGithubUrl(fork.url ?? "", fork.repo);
      const fields: ForkInput = {
        ...(repoChanged ? { repo: trimmedRepo } : {}),
        branch,
        ...(autoUpdateUrl ? {} : { url: trimmedUrl }),
        best_result: bestResult,
        ...(isAdmin || verified !== fork.verified ? { verified } : {}),
        mode,
        notes,
      };
      const saved = await updateFork(fork.id, fields);
      toast.success(repoChanged ? `${fork.repo} renamed to ${saved.fork.repo}` : `${saved.fork.repo} saved`);
      if (repoChanged) await refresh();
    } else {
      const r = repo.trim();
      await addFork({
        device_slug: deviceSlug ?? null,
        repo: r,
        branch,
        url: url.trim() || `https://github.com/${r}`,
        best_result: bestResult,
        verified,
        mode,
        notes,
      });
      toast.success(`${r} added`);
      setRepo("");
      setBranch("");
      setUrl("");
      setBestResult("");
      setVerified("fork-claim");
      setMode("native");
      setNotes("");
    }
    setOpen(false);
    if (onSaved) await onSaved();
    await router.invalidate();
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    void save();
  }

  return (
    <>
    <PrimaryAction onClick={() => handleOpenChange(true)} aria-label={editing ? `Edit ${fork.repo}` : undefined}>
      {editing ? "Edit" : "Add fork"}
    </PrimaryAction>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${fork.repo}` : "Add fork"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {!editing || canRename ? (
            <Field
              id={`${idp}-repo`}
              label="Repo"
              hint={editing ? "owner/name on GitHub (keeps links and main repo)" : "owner/name on GitHub"}
            >
              <Input
                id={`${idp}-repo`}
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="owner/OneiOS"
                pattern={editing ? undefined : "[A-Za-z0-9_.\\-]+/[A-Za-z0-9_.\\-]+"}
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </Field>
          ) : null}
          <Field id={`${idp}-branch`} label="Branch">
            <Input
              id={`${idp}-branch`}
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
            />
          </Field>
          <Field id={`${idp}-url`} label="URL">
            <Input
              id={`${idp}-url`}
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={repo ? `https://github.com/${repo}` : "https://github.com/owner/OneiOS"}
            />
          </Field>
          <Field id={`${idp}-result`} label="Best result">
            <Input id={`${idp}-result`} value={bestResult} onChange={(e) => setBestResult(e.target.value)} />
          </Field>
          <Field
            id={`${idp}-verified`}
            label="Verified"
            hint="fork-claim until reproduced on hardware; merged only for code in main"
          >
            <NativeSelect
              id={`${idp}-verified`}
              value={verified}
              onChange={(e) => setVerified(e.target.value as Verified)}
            >
              {VERIFIED.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            id={`${idp}-mode`}
            label="Mode"
            hint="Native port, software emulator, or emulator with rooted native boot takeover"
          >
            <NativeSelect
              id={`${idp}-mode`}
              value={mode}
              onChange={(e) => setMode(e.target.value as ForkMode)}
            >
              {FORK_MODES.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m] ?? m}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field id={`${idp}-notes`} label="Notes">
            <Textarea id={`${idp}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving" : editing ? "Save" : "Add fork"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  );
}
