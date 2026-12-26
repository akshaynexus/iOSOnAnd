// scripts/import-rules.mjs — when an import script (sync-hakios, sync-hackiosx)
// may write a status row. One rule for all of them, so a sync never makes a
// phone look worse than it is:
//
//   - an empty or unknown cell: written;
//   - a row a person wrote (its detail does not start with an import tag, or
//     names the maintainer): never changed;
//   - an imported row (this sync's or another's): changed only to more
//     progress (works > in-progress > broken). The same state with a new
//     detail refreshes this sync's own row. A source that now reports less is
//     not written: it goes to the report for a person to check.

export const RANK = { works: 3, 'in-progress': 2, broken: 1, unknown: 0 };

/** Details that importers write; anything else came from a person. */
const IMPORTED = /^(reddit claim|HakiOS registry|hackiosx\.dev|repo claim)\b/i;

export const isMaintainerRow = (row) => /maintainer/i.test(row?.detail || '');
export const isImportedRow = (row) => IMPORTED.test(row?.detail || '') && !isMaintainerRow(row);

/**
 * What to do with `cell` ({state, detail}) over the current row `cur`, for the
 * sync whose details start with `tag`.
 * -> {write: true, why} or {write: false, why} (why: null when nothing changes).
 */
export function decide(cur, cell, tag) {
  if (!cur || cur.state === 'unknown') return { write: true, why: 'empty' };
  if (!isImportedRow(cur)) return { write: false, why: isMaintainerRow(cur) ? 'maintainer row' : `kept a person's row (${cur.state}: ${String(cur.detail || '').slice(0, 80)})` };
  const up = RANK[cell.state] - RANK[cur.state];
  if (up > 0) return { write: true, why: `more progress than ${cur.state}` };
  const own = String(cur.detail || '').startsWith(tag);
  if (up === 0) {
    if (own && cur.detail !== cell.detail) return { write: true, why: 'resync' };
    return { write: false, why: null };
  }
  return { write: false, why: `source reports less (${cur.state} -> ${cell.state}): not lowered, check by hand` };
}

/** Keep evidence on the named port. A list of project components is only
 * unambiguous when it includes the chosen main or just one repo. */
export function reportRepo(device, names) {
  const candidates = new Set(names.filter(Boolean).map(r => r.toLowerCase()));
  if (candidates.size === 1) return names.find(Boolean);
  if (device?.main_repo && candidates.has(device.main_repo.toLowerCase())) return device.main_repo;
  return null;
}

/** Read the same report the importer will edit. During a dry run a proposed
 * new link has no results yet. Never use main's cells for a different port. */
export async function readReport(api, device, repo, apply) {
  const matches = name => name?.toLowerCase() === repo.toLowerCase();
  if (!apply && !device.supported_by?.some(s => matches(s.repo))) return { statuses: [] };
  const { device: report } = await api('GET', `/api/devices/${encodeURIComponent(device.slug)}?repo=${encodeURIComponent(repo)}`);
  if (!matches(report?.result_repo)) throw new Error('tracker did not return the requested repo');
  return report;
}

/** Compare evidence and fill empty summary fields within one linked repo. */
export async function importReport({ api, device, repo, cells, summary, tag, apply, report }) {
  const slug = device.slug;
  const target = { device: slug, repo };
  try {
    const current = await readReport(api, device, repo, apply);
    const patch = Object.fromEntries(Object.entries(summary).filter(([k, v]) => v && (!current[k] || (k === 'status' && current[k] === 'unknown'))));
    if (Object.keys(patch).length) {
      report.devices.push({ action: 'update', slug, repo, set: patch });
      if (apply) await api('PATCH', `/api/devices/${slug}`, { repo, ...patch });
    }
    const rows = new Map(current.statuses.map(r => [r.area_slug, r]));
    for (const [area, cell] of cells) {
      const cur = rows.get(area);
      const { write, why } = decide(cur, cell, tag);
      const entry = { ...target, area, state: cell.state, was: cur?.state ?? null, detail: cell.detail, why };
      if (!write) {
        if (why) report.skipped.push(entry);
        continue;
      }
      report.statuses.push(entry);
      if (apply) {
        try {
          await api('PUT', '/api/status', { ...target, area, ...cell });
        } catch (e) {
          report.errors.push({ ...target, area, error: String(e.message || e) });
        }
      }
    }
  } catch (e) {
    report.errors.push({ ...target, error: String(e.message || e) });
  }
}
