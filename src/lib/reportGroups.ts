// Shared D1 expressions for historical data and new uploads. Normalize before
// COUNT(DISTINCT ...), AVG and the per-sensor privacy thresholds are applied.
import { galaxyFamilies } from './reportLabels';

const model = "UPPER(REPLACE(TRIM(device_model), '_', '-'))";
const code = `SUBSTR(${model}, 4, 4)`;
const family = Object.entries(galaxyFamilies)
  .map(([prefix, [key]]) => `WHEN '${prefix}' THEN '${key}'`)
  .join(' ');

// Match only a leading SM- code, with an optional regional suffix (U, U1, B, 0, …).
const suffix = `SUBSTR(${model} || ' ', 8)`;
export const PHONE_KEY = `COALESCE(device_slug,
  CASE WHEN ${model} LIKE 'SM-%' AND (
    ${suffix} GLOB '[^A-Z0-9_]*' OR ${suffix} GLOB '[A-Z0][^A-Z0-9_]*' OR ${suffix} GLOB '[A-Z]1[^A-Z0-9_]*'
  ) THEN CASE ${code} ${family} END END,
  NULLIF(TRIM(SUBSTR(device_model, 1, INSTR(device_model || ' · Android ', ' · Android ') - 1)), ''), 'unknown')`;

// Reports include the guest OS and kernel after the runtime release.
// Preserve prerelease names, and keep the full string on individual records.
export const RUNTIME_VERSION = "TRIM(SUBSTR(runtime_version, 1, INSTR(runtime_version || ' / iOS ', ' / iOS ') - 1))";

export interface PhoneRuntimeGroup {
  device_key: string;
  label: string;
  runtime_version: string;
  sessions: number;
  installs: number;
  reports: number;
  reports_fixed: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
  faults: number;
  last_at: string;
}

export interface GroupOptions {
  phones: Array<{ key: string; label: string }>;
  runtimes: string[];
}

// A missing runtime includes every release. An explicit empty value selects
// records for which the uploader didn't supply a runtime.
export function groupFilter(device: string | null, runtime: string | null, projected = false) {
  const clauses: string[] = [];
  const values: string[] = [];
  if (device) {
    clauses.push(`${projected ? 'k' : PHONE_KEY} = ?`);
    values.push(device);
  }
  if (runtime !== null) {
    clauses.push(`${projected ? 'release_key' : RUNTIME_VERSION} = ?`);
    values.push(runtime);
  }
  const condition = clauses.join(' AND ');
  return { clauses, values, where: condition ? 'WHERE ' + condition : '', and: condition ? 'AND ' + condition : '' };
}

// Use the highest measured session maximum. No peak is inferred from an
// average or a sampled chart, and a measured zero remains a valid peak.
export const FPS_MAX_SQL = `MAX(CASE WHEN json_type(metrics, '$.fps.max') IN ('integer', 'real')
  AND json_extract(metrics, '$.fps.max') >= 0 THEN json_extract(metrics, '$.fps.max') END) AS fps_max`;

// The two event sources share a fingerprint space. Compute the install count
// after the union, and keep report metrics out of the session measurements.
export const GROUP_STATS_SQL = `
  SELECT k AS device_key, release_key AS runtime_version, MAX(device_slug) AS slug,
         MAX(device_model) AS model, COUNT(DISTINCT NULLIF(device_fp, '')) AS installs,
         SUM(is_session) AS sessions, COUNT(*) - SUM(is_session) AS reports,
         SUM(is_fixed) AS reports_fixed,
         AVG(json_extract(metrics, '$.fps.avg')) AS fps_avg,
         MIN(json_extract(metrics, '$.fps.min')) AS fps_min,
         ${FPS_MAX_SQL},
         SUM(COALESCE(json_extract(metrics, '$.faults.panics'), 0)
           + COALESCE(json_extract(metrics, '$.faults.kernel_faults'), 0)
           + COALESCE(json_extract(metrics, '$.faults.host_faults'), 0)
           + COALESCE(json_extract(metrics, '$.faults.jetsam'), 0)
           + COALESCE(json_extract(metrics, '$.faults.crashes'), 0)) AS faults,
         MAX(created_at) AS last_at
    FROM (
      SELECT ${PHONE_KEY} AS k, ${RUNTIME_VERSION} AS release_key, device_slug, device_model,
             device_fp, created_at, metrics, 1 AS is_session, 0 AS is_fixed FROM telemetry
      UNION ALL
      SELECT ${PHONE_KEY}, ${RUNTIME_VERSION}, device_slug, device_model,
             device_fp, created_at, NULL, 0, issue_state = 'completed' FROM reports
    )
    GROUP BY k, release_key ORDER BY sessions DESC, last_at DESC, k, release_key`;
