import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAuth } from "@/components/auth";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAction } from "@/components/useAction";
import { setDeviceMainRepo } from "@/lib/client";

/** Offered on a linked repo, on the phone and under My repos. */
export function SetMainRepo({
  device, repo, current, onChanged,
}: {
  device: { slug: string; name: string };
  repo: string;
  current?: string | null;
  onChanged?: () => Promise<void>;
}) {
  const { isAdmin, canManageRepo } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [save, saving] = useAction(async () => {
    await setDeviceMainRepo(device.slug, repo);
    setOpen(false);
    toast.success(`${repo} is now the main repo for ${device.name}`);
    await Promise.all([onChanged?.(), router.invalidate()]);
  });

  if (!isAdmin && !(current && canManageRepo(current) && canManageRepo(repo))) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="outline" size="xs" disabled={saving} className="pointer-coarse:h-11" />}
        aria-label={`Set ${repo} as main repo for ${device.name}`}
      >
        Set as main
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{current ? "Change main repo?" : "Set main repo?"}</DialogTitle>
          <DialogDescription className="break-words">
            Use <strong className="text-foreground">{repo}</strong> for {device.name}?
            {current ? ` ${current} will stay linked.` : ""}
          </DialogDescription>
        </DialogHeader>
        <p>
          The new repo’s maintainers will be able to edit this phone.
          {current ? " Anyone with access only through the old repo will lose it." : ""}
        </p>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Set as main"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
