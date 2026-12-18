import type { BasedOn } from "@/lib/client";

export const USE_CATEGORIES = [
  "Kernel",
  "Boot & Loader",
  "GPU & Metal",
  "Drivers",
  "App & Image",
  "Tools",
  "References",
] as const;

export type UseCategory = (typeof USE_CATEGORIES)[number];

export interface UseGroup {
  category: UseCategory;
  items: BasedOn[];
}

const REFERENCE_NOTE =
  /\b(reference: see refs\.md|riferimento hardware|hardware inventory|hardware map|board reference|soc cross-check|touch wiring reference|closest hakios port|a little bit from|panel\/touch\/pmic details)\b/;

const TOOLS_REPO = /\/(applebox|ownervisor|xnuprelink|mapple_build|manifest|darwin-xnu-build|slop)$/;
const TOOLS_NOTE =
  /\b(oneios-tool|op10tool|a52s-dev|debug tools|debug shell|single-command debug wrapper|build environment|toolchain|fileset emitter)\b/;

const GPU_REPO =
  /\/(nativemetal|nativeadreno|adrenometal|adreno\d+|adrenopm4|armsmmu4k|mali-g\d+|malimetal|hakios-metal|metal2vulkan|mapple_gpu_[^/]+|itensor)$/;
const GPU_NOTE =
  /\b(metal|metal2vulkan|turnip|panfrost|panvk|adreno|mali-g\d+|gpu stack|gpu\/mali|air->nir|air metal|eagl bridge|shader translation)\b/;

const BOOT_REPO = /\/(mu-silicium|mu-silicum-|darwinboot|uniloader|mapple_loader|xnu-opencore|beyond2lte-uefi|uefi-)/;
const BOOT_NOTE =
  /\b(uefi|darwinboot|uniloader|mtkloader|opencore|openduet|u-boot|boot-shim|boot chain|loader patch|efi loader|xnuloader)\b/;

const DRIVERS_REPO = /\/(nativemobiledisplay|armcpu|armdtplatform|ramblock|shenghidinput|virtiommioblock|qcabluetooth)$/;
const DRIVERS_NOTE = /\b(display driver|board driver|hid|virtio_blk|bt, front camera|haptics, thermal|bluetooth|wifinet)\b/;

const APP_REPO = /\/(hackios-xnu-userland|oneos|onelineage|mysticgsi|qemu-ios)$/;
const APP_NOTE = /\b(userland|switcher app|hot-switch|guest images|image build model|apfs image builder|qemu-ios)\b/;

const KERNEL_REPO =
  /\/(unixnu|unixnu-[^/]+|hakios-xnu-kernel|xnu_kernel_[^/]+|scion-kernel|pixelios-kernel|xnu|xnu-kernel-[^/]+|s21xnu)$/;
const KERNEL_NOTE =
  /\b(xnu|kernel|soc layer|unixnu device repository|unixnu port|unixnu board port|unixnu framework|hakios device|hakios repository)\b/;

const EXPLICIT_CATEGORY: Record<string, UseCategory> = {
  kernel: "Kernel",
  boot: "Boot & Loader",
  gpu: "GPU & Metal",
  drivers: "Drivers",
  app: "App & Image",
  tools: "Tools",
  reference: "References",
};

/** Classify one `uses` lineage entry into a functional category. */
export function classifyUse(item: Pick<BasedOn, "base" | "note" | "category">): UseCategory {
  const explicit = item.category ? EXPLICIT_CATEGORY[item.category.toLowerCase()] : undefined;
  if (explicit) return explicit;
  const b = (item.base ?? "").toLowerCase();
  const n = (item.note ?? "").toLowerCase();

  if (/^reference\b/.test(n) || REFERENCE_NOTE.test(n)) return "References";
  if (TOOLS_REPO.test(b) || TOOLS_NOTE.test(n)) return "Tools";
  if (GPU_REPO.test(b) || /^gpu:/.test(n) || (b !== "unixnu/unixnu" && GPU_NOTE.test(n))) return "GPU & Metal";
  if (BOOT_REPO.test(b) || (b !== "unixnu/unixnu" && BOOT_NOTE.test(n))) return "Boot & Loader";
  if (DRIVERS_REPO.test(b) || DRIVERS_NOTE.test(n)) return "Drivers";
  if (APP_REPO.test(b) || APP_NOTE.test(n)) return "App & Image";
  if (KERNEL_REPO.test(b) || KERNEL_NOTE.test(n)) return "Kernel";
  return "References";
}

/** Group `uses` entries into ordered, non-empty functional categories. */
export function groupUses(items: BasedOn[]): UseGroup[] {
  const buckets = new Map<UseCategory, BasedOn[]>();
  for (const item of items) {
    const cat = classifyUse(item);
    const list = buckets.get(cat);
    if (list) list.push(item);
    else buckets.set(cat, [item]);
  }
  return USE_CATEGORIES.flatMap((category) => {
    const list = buckets.get(category);
    if (!list?.length) return [];
    return [{ category, items: [...list].sort((a, b) => a.base.localeCompare(b.base)) }];
  });
}

/** Strip file:line prefixes from a note for cleaner hover tooltips. */
export function shortUseRole(note: string | undefined): string | undefined {
  if (!note) return undefined;
  const cleaned = note
    .replace(/^(?:[A-Za-z0-9_./-]+:\d+(?:-\d+)?(?:,\s*)?)+:\s*/i, "")
    .replace(/^(?:README(?:\.md)?(?::\d+)?\s*(?:Credits)?|Credits|GPU|NOTICE)\s*:\s*/i, "")
    .replace(/,\s*(?:Direct|required|Use it)\s*$/i, "")
    .trim();
  return cleaned || note;
}
