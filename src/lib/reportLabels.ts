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
