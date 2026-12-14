/** Normalize labels without changing the device identifier used by filters. */
export function phoneReportLabel(device: {
  device_name?: string | null;
  device_slug?: string | null;
  device_model?: string | null;
}): string {
  if (device.device_name) return device.device_name;
  const model = device.device_model?.trim() ?? "";
  const galaxy = /\bSM[-_]S(928|938|948)[A-Z0-9]*\b/i.exec(model);
  if (galaxy) return `Galaxy S${{ "928": "24", "938": "25", "948": "26" }[galaxy[1]]} Ultra`;
  const ultra = /^s(24|25|26)-ultra$/.exec(device.device_slug ?? "");
  if (ultra) return `Galaxy S${ultra[1]} Ultra`;
  return model || device.device_slug || "Unknown phone";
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
