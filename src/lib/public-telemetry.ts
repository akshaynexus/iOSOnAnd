// This is a public client identifier, not an account token or authentication secret.
export const PUBLIC_TELEMETRY_CLIENT = 'oneios-android-telemetry-v1';
// Shared app-client quota row; ordinary token IDs are positive SQLite row IDs.
export const PUBLIC_TELEMETRY_RATE_ID = -1;
export const PUBLIC_TELEMETRY_MAX_BYTES = 64 * 1024;

const VERSION = /^v?\d{1,8}\.\d{1,8}\.\d{1,8}(?:[-+][A-Za-z0-9.+_-]{1,32})?$/;
const APP_VERSION = /^v?\d{1,8}\.\d{1,8}\.\d{1,8}(?:[-+][A-Za-z0-9.+_-]{1,32})?(?: \(\d{1,10}\))?$/;
const PHONE_MODEL = /^(?=.*[A-Za-z])[A-Za-z0-9 .+_-]{1,64}$/;

// Do not accidentally make a free-text field public by treating it as a build label.
export function publicClientLabels(appVersion: string, runtimeVersion: string, deviceModel: string) {
  return {
    app_version: APP_VERSION.test(appVersion) ? appVersion : '',
    runtime_version: VERSION.test(runtimeVersion) ? runtimeVersion : '',
    device_model: PHONE_MODEL.test(deviceModel) && !/\d{15,}|[A-Fa-f0-9]{32,}/.test(deviceModel) ? deviceModel : '',
  };
}

export function isPublicTelemetryClient(request: Request): boolean {
  const pathname = new URL(request.url).pathname;
  if (request.method !== 'POST' || pathname !== '/api/telemetry') return false;
  const bearer = /^bearer\s+([^\s]+)$/i.exec(request.headers.get('authorization')?.trim() || '');
  return bearer?.[1] === PUBLIC_TELEMETRY_CLIENT;
}

function object(raw: unknown): Record<string, unknown> | null {
  return raw != null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
}

/** Public clients can send numeric performance data, not log text or free-form diagnostics. */
export function publicClientMetrics(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const readNumbers = (record: Record<string, unknown>, keys: readonly string[], min: number, max: number) => {
    const numbers: Record<string, number> = {};
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) numbers[key] = value;
    }
    return numbers;
  };
  Object.assign(out, readNumbers(raw, ['duration_s'], 0, 7 * 24 * 3600));
  const groups = [
    ['fps', ['avg', 'min', 'max'], 0, 1000],
    ['temp', ['soc_avg_c', 'soc_max_c', 'case_max_c', 'battery_max_c'], -80, 180],
    ['battery', ['discharge_avg_ma', 'discharge_peak_ma'], -50000, 50000],
    ['faults', ['panics', 'kernel_faults', 'host_faults', 'jetsam', 'crashes'], 0, 10000000],
  ] as const;
  for (const [kind, keys, min, max] of groups) {
    const src = object(raw[kind]);
    if (!src) continue;
    const aggregates = readNumbers(src, keys, min, max);
    if (Object.keys(aggregates).length) out[kind] = aggregates;
  }
  return out;
}
