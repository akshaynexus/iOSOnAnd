// Repair only engine values proven by the SHA-256 of the original attested
// performance JSON. Older tracker builds stripped runtime_engine on storage.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// oneios-log writes sorted JSON object keys and f64 readings with a decimal
// even when integral. Anything we cannot reproduce byte for byte is skipped.
const floats = new Set(['avg', 'min', 'max', 'v', 'soc', 'case', 'bat', 'soc_avg_c', 'soc_max_c', 'case_max_c', 'battery_max_c']);
function encode(value, key) {
  if (Array.isArray(value)) return '[' + value.map((v) => encode(v)).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + encode(value[k], k)).join(',') + '}';
  }
  if (Number.isInteger(value) && floats.has(key)) return value.toFixed(1);
  return JSON.stringify(value);
}

export function verifiedEngine({ metrics, runtime_version, metrics_sha256 }) {
  const stored = JSON.parse(metrics);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored) || 'runtime_engine' in stored) return null;
  for (const runtime_engine of ['xnu', 'ikernel', 'gunyah']) {
    const candidate = encode({ ...stored, runtime_engine, runtime_version });
    if (createHash('sha256').update(candidate).digest('hex') === metrics_sha256) return runtime_engine;
  }
  return null;
}

function run() {
  const flags = process.argv.slice(2);
  if (flags.some((x) => x !== '--remote' && x !== '--apply')) throw Error('Expected [--remote] [--apply]');
  function query(sql) {
    const output = execFileSync('node_modules/.bin/wrangler', [
      'd1', 'execute', 'oneios-tracker', flags.includes('--remote') ? '--remote' : '--local', '--json', '--command', sql,
    ], { maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    const [result] = JSON.parse(output.toString());
    if (!result.success) throw Error('D1 query failed');
    return result;
  }

  const counts = { checked: 0, verified: 0, restored: 0 };
  let lastId = 0;
  for (;;) {
    const rows = query(`SELECT id, runtime_version, metrics_sha256, metrics FROM telemetry
      WHERE id > ${lastId} AND json_type(metrics, '$.runtime_engine') IS NULL
        AND json_type(metrics, '$.config') IS NULL AND json_type(metrics, '$.failed') IS NULL
        AND json_type(metrics, '$.worked') IS NULL AND json_type(metrics, '$.faults.exit_reason') IS NULL
      ORDER BY id LIMIT 50`).results;
    if (!rows.length) break;
    const matches = [];
    for (const row of rows) {
      if (!Number.isSafeInteger(row.id) || row.id <= lastId) throw Error('Invalid telemetry ID');
      lastId = row.id;
      counts.checked++;
      const engine = verifiedEngine(row);
      if (engine) matches.push(`(${row.id}, '${row.metrics_sha256}', '${engine}')`);
    }
    counts.verified += matches.length;
    if (flags.includes('--apply') && matches.length) {
      const result = query(`WITH verified(row_id, sha, engine) AS (VALUES ${matches.join(',')})
        UPDATE telemetry SET metrics = json_set(metrics, '$.runtime_engine', verified.engine)
        FROM verified WHERE telemetry.id = verified.row_id AND metrics_sha256 = verified.sha
          AND json_type(metrics, '$.runtime_engine') IS NULL`);
      counts.restored += result.meta.changes;
    }
    if (rows.length < 50) break;
  }
  console.log(counts);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
