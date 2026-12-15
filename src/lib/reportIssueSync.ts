import type { exec, queryFirst } from './db';
import { mapIssueState } from './reportscan';

type SyncDb = { exec: typeof exec; queryFirst: typeof queryFirst };

// The first run catches up historical reports. After that, ask for changes
// since the start of the last successful run, with overlap for clock skew.
// Never rely on the app-report label, which may be missing or removed.
export async function syncLinkedIssues(
  db: SyncDb,
  repo: string,
  getPage: (url: URL) => Promise<Response>,
  now = new Date(),
) {
  const key = `issues:${repo}`;
  const checkpoint = await db.queryFirst<{ previous: string | null }>(
    `SELECT (SELECT fetched_at FROM github_cache WHERE key = ?) AS previous
       WHERE EXISTS (SELECT 1 FROM reports WHERE issue_number IS NOT NULL)`,
    [key],
  );
  if (!checkpoint) return;

  const at = now.toISOString();
  const url = new URL(`https://api.github.com/repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=100`);
  if (checkpoint.previous) url.searchParams.set('since', new Date(Date.parse(checkpoint.previous) - 60_000).toISOString());
  for (let page = 1; ; page++) {
    url.searchParams.set('page', String(page));
    const response = await getPage(url);
    if (!response.ok) throw new Error(`GitHub issue sync failed (HTTP ${response.status})`);
    const issues = await response.json();
    if (!Array.isArray(issues)) throw new Error('Invalid GitHub issue list');
    const states: Record<number, string> = {};
    for (const issue of issues) {
      if (issue?.pull_request) continue;
      const state = mapIssueState(issue?.state, issue?.state_reason);
      if (!Number.isSafeInteger(issue?.number) || state === 'unknown') throw new Error('Invalid GitHub issue state');
      states[issue.number] = state;
    }
    // One write per page. Only match linked reports and respect newer
    // detail-page refreshes that may have raced this request.
    if (Object.keys(states).length) {
      await db.exec(
        `UPDATE reports SET issue_state = item.value, issue_synced_at = ?1,
            updated_at = CASE WHEN issue_state <> item.value THEN ?1 ELSE updated_at END
           FROM json_each(?2) AS item
          WHERE issue_number = CAST(item.key AS INTEGER)
            AND (issue_synced_at IS NULL OR issue_synced_at < ?1)`,
        [at, JSON.stringify(states)],
      );
    }
    if (!response.headers.get('link')?.includes('rel="next"')) break;
  }
  // A failed page leaves the checkpoint untouched so the next run retries it.
  await db.exec(
    `INSERT INTO github_cache (key, fetched_at, checked_at) VALUES (?1, ?2, ?2)
       ON CONFLICT(key) DO UPDATE SET fetched_at = excluded.fetched_at, checked_at = excluded.checked_at
       WHERE github_cache.fetched_at < excluded.fetched_at`,
    [key, at],
  );
}
