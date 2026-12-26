import { useEffect, useId, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Field } from "@/components/Field";
import { Panel } from "@/components/ProfileParts";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAction } from "@/components/useAction";
import { decideTakeover, listTakeovers, requestTakeover, type Takeover } from "@/lib/client";
import { formatDate } from "@/lib/utils";

export function RequestTakeover({ slug, currentId, current, repo }: { slug: string; currentId: number; current: string; repo: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    void listTakeovers("mine").then(({ takeovers }) => {
      if (active) setPending(takeovers.some(t => t.status === "pending" && t.device_slug === slug && t.replacement_repo === repo));
    }, () => {});
    return () => { active = false; };
  }, [repo, slug]);
  const [send, busy] = useAction(async () => {
    await requestTakeover(slug, repo, currentId, note.trim());
    setPending(true);
    setOpen(false);
    toast.success("Takeover requested");
  });

  if (pending) return <Link to="/profile" search={{ tab: "claims" }} className="text-xs underline underline-offset-4">Takeover pending</Link>;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="xs" className="pointer-coarse:h-11" />}>
        Request takeover
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request main repo change</DialogTitle>
          <DialogDescription className="break-words">
            {current} has no listed maintainers. If an admin approves, this phone will show the results from {repo} by default.
            Both repos keep their maintainers and results.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); void send(); }}>
          <Field id={id} label="Why should this repo take over?" hint="Include a link to recent builds, tests or development.">
            <Textarea id={id} value={note} onChange={e => setNote(e.target.value)} required maxLength={1000} aria-describedby={id + "-hint"} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy || !note.trim()}>Send request</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MyTakeovers() {
  const [requests, setRequests] = useState<Takeover[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void listTakeovers("mine").then(r => setRequests(r.takeovers), () => setFailed(true));
  }, []);
  const [withdraw, busy] = useAction(async (id: number) => {
    const { takeover } = await decideTakeover(id, "withdraw");
    setRequests(prev => prev?.map(t => t.id === id ? takeover : t) ?? []);
    toast.success("Request withdrawn");
  });
  return (
    <Panel title="My takeover requests">
      {failed ? <p role="alert">Could not load takeover requests.</p> : !requests ? <p>Loading requests…</p> : !requests.length ? (
        <p className="text-sm text-muted-foreground">If a phone’s main repo has no maintainers, request a takeover from your repo on the phone page.</p>
      ) : (
        <ul className="divide-y">
          {requests.map(t => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1 break-words">
                <Link to="/device/$slug" params={{ slug: t.device_slug }} className="font-medium hover:underline">{t.device_slug}</Link>
                <p>{t.current_repo} → {t.replacement_repo}</p>
                <p className="text-muted-foreground">{t.note}</p>
              </div>
              <span className="capitalize">{t.status}</span>
              <time dateTime={t.updated} className="text-muted-foreground">{formatDate(t.updated)}</time>
              {t.status === "pending" ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void withdraw(t.id)}>Withdraw</Button> : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
