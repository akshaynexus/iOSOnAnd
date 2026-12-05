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
