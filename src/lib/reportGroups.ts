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
