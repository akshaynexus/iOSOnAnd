// Only group known model families. A region or carrier suffix can change
// without changing the phone. Never infer a tracked device link from a name.
export const galaxyFamilies = {
  A556: ["a55", "Galaxy A55"],
  A566: ["a56", "Galaxy A56"],
  S911: ["s23", "Galaxy S23"],
  S918: ["s23-ultra", "Galaxy S23 Ultra"],
  S928: ["s24-ultra", "Galaxy S24 Ultra"],
  S931: ["s25", "Galaxy S25"],
  S936: ["s25-plus", "Galaxy S25+"],
  S938: ["s25-ultra", "Galaxy S25 Ultra"],
  S942: ["s26", "Galaxy S26"],
  S948: ["s26-ultra", "Galaxy S26 Ultra"],
} as const;

function galaxy(model: string) {
  const code = /^SM[-_]([AS]\d{3})(?:[A-Z]1?|0)?\b/i.exec(model)?.[1].toUpperCase();
  return code ? galaxyFamilies[code as keyof typeof galaxyFamilies] : undefined;
}

export function modelLabel(model: string) {
  return model.trim().split(" · Android ")[0].trim();
}

/** Also accepts older links that included the entire Android build. */
export function phoneGroupKey(model: string) {
  return galaxy(model.trim())?.[0] ?? (modelLabel(model) || "unknown");
}

export function phoneReportLabel(device: {
  device_name?: string | null;
  device_slug?: string | null;
  device_model?: string | null;
}): string {
  const model = modelLabel(device.device_model ?? "");
  const tracked = Object.values(galaxyFamilies).find(([key]) => key === device.device_slug);
  return device.device_name?.trim() || tracked?.[1] || galaxy(model)?.[1] || model || device.device_slug || "Unknown phone";
}

export function runtimeLabel(version: string) {
  return version.split(" / iOS ")[0].trim() || "Version unrecorded";
}

export function runtimeEngine(value: unknown): "xnu" | "gunyah" | "ikernel" | null {
  return value === "xnu" || value === "gunyah" || value === "ikernel" ? value : null;
}

export function runtimeEngineLabel(value: unknown): string {
  switch (runtimeEngine(value)) {
    case "xnu": return "Hosted XNU";
    case "gunyah": return "Gunyah";
    case "ikernel": return "iKernel + xnuhost";
    default: return "Engine unrecorded";
  }
}

export interface CatalogMatchRow {
  brand: string;
  name: string;
}

const ASCII_PRINTABLE = /^[\x20-\x7e]+$/;

/**
 * Extract normalized model lookup tokens from a raw `device_model` string
 * (e.g. "NX809J · Android 16 (36)" -> ["NX809J"], "SM-S938B (pa3q)" -> ["SM-S938B", "pa3q"]).
 */
export function extractModelCandidates(rawModel: string): string[] {
  const base = modelLabel(rawModel || "");
  if (!base) return [];
  const out: string[] = [];
  const push = (s: string) => {
    const t = s.trim();
    if (t.length >= 3 && t.length <= 64 && !out.includes(t)) out.push(t);
  };
  push(base);
  const beforeParen = base.split("(")[0].trim();
  if (beforeParen && beforeParen !== base) push(beforeParen);
  for (const part of base.split(/[\s(),/]+/)) {
    if (part.length >= 3 && /[A-Za-z]/.test(part) && /\d/.test(part)) push(part);
  }
  return out.slice(0, 4);
}

/**
 * Format a catalog (brand, name) pair cleanly without duplicating the brand
 * ("REDMAGIC", "REDMAGIC 11 Pro+" -> "REDMAGIC 11 Pro+"; "OnePlus", "13" -> "OnePlus 13").
 */
export function formatCatalogName(brand: string, name: string): string {
  const b = brand.trim();
  const n = name.trim();
  if (!n) return b;
  if (!b) return n;
  if (n.toLowerCase().startsWith(b.toLowerCase())) return n;
  if (/^(galaxy|pixel|redmi|poco|redmagic|rog|xperia|moto|thinkphone|nothing|fairphone)\b/i.test(n)) return n;
  return `${b} ${n}`;
}

/**
 * Pick the cleanest marketing name when multiple Google Play catalog entries
 * share a model code (e.g. NX809J -> "REDMAGIC 11 Pro+" over "红魔11 Pro游戏手机").
 */
export function pickBestCatalogName(rows: ReadonlyArray<CatalogMatchRow>): string | null {
  if (!rows.length) return null;
  const scored = rows
    .filter((r) => r.name && r.name.trim())
    .map((r) => {
      const formatted = formatCatalogName(r.brand || "", r.name);
      const ascii = ASCII_PRINTABLE.test(formatted) ? 1 : 0;
      return { formatted, ascii, len: formatted.length };
    })
    .sort((a, b) => b.ascii - a.ascii || a.len - b.len || a.formatted.localeCompare(b.formatted));
  return scored[0]?.formatted ?? null;
}
