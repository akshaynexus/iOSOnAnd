// src/lib/modelLookup.ts — resolve raw Android Build.MODEL strings (e.g.
// "NX809J · Android 16 (36)") to human-readable marketing names using the
// free Google Play certified Android device catalog already stored in D1
// (`device_catalog`, loaded by scripts/sync-catalog.mjs).

import { queryBatch, type BatchQuery } from '@/lib/db';
import {
  extractModelCandidates,
  modelLabel,
  pickBestCatalogName,
  type CatalogMatchRow,
} from '@/lib/reportLabels';

export { extractModelCandidates, formatCatalogName, pickBestCatalogName, type CatalogMatchRow } from '@/lib/reportLabels';

/**
 * Batch-resolve raw `device_model` strings against D1 `device_catalog`.
 * Returns a Map from the normalized `modelLabel(raw)` -> human-readable name.
 * Never throws when `device_catalog` is empty or unavailable.
 */
export async function resolveCatalogNames(rawModels: Iterable<string>): Promise<Map<string, string>> {
  const keyToCandidates = new Map<string, string[]>();
  for (const raw of rawModels) {
    const key = modelLabel(raw || '');
    if (!key || keyToCandidates.has(key)) continue;
    const cands = extractModelCandidates(raw);
    if (cands.length) keyToCandidates.set(key, cands);
  }
  const out = new Map<string, string>();
  if (keyToCandidates.size === 0) return out;

  const uniqueTokens: string[] = [];
  const tokenSet = new Set<string>();
  for (const cands of keyToCandidates.values()) {
    for (const c of cands) {
      const u = c.toUpperCase();
      if (!tokenSet.has(u)) {
        tokenSet.add(u);
        uniqueTokens.push(u);
      }
    }
  }
  const limited = uniqueTokens.slice(0, 60);
  const queries: BatchQuery[] = limited.map((tok) => ({
    sql: `SELECT brand, name FROM device_catalog
          WHERE (',' || UPPER(models) || ',') LIKE ?
             OR (',' || UPPER(codenames) || ',') LIKE ?
          LIMIT 8`,
    params: [`%,${tok},%`, `%,${tok},%`],
  }));

  let results: unknown[][];
  try {
    results = await queryBatch(queries);
  } catch {
    return out;
  }

  const tokenToName = new Map<string, string>();
  for (let i = 0; i < limited.length; i++) {
    const rows = (results[i] ?? []) as CatalogMatchRow[];
    const name = pickBestCatalogName(rows);
    if (name) tokenToName.set(limited[i], name);
  }

  for (const [key, cands] of keyToCandidates) {
    for (const c of cands) {
      const hit = tokenToName.get(c.toUpperCase());
      if (hit) {
        out.set(key, hit);
        break;
      }
    }
  }
  return out;
}
