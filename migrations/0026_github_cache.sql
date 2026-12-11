-- 0026: a small server-side cache for GitHub API reads the tracker shows on
-- its pages, so page views never call GitHub directly. First user: the
-- OneiOS release download counts on /reports (GET /api/telemetry/stats),
-- key 'releases:akshaynexus/OneiOS'. Additive only, D1-safe.
--
-- body        the summarized JSON the tracker serves (not GitHub's raw reply)
-- fetched_at  when body was last fetched successfully ('' when never)
-- checked_at  when GitHub was last asked (success or failure); the 1 h TTL
--             and the retry back-off after a failure are counted from it
-- error       the last failure ('' after a success)

CREATE TABLE IF NOT EXISTS github_cache (
  key        TEXT PRIMARY KEY,
  body       TEXT NOT NULL DEFAULT '',
  fetched_at TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL DEFAULT '',
  error      TEXT NOT NULL DEFAULT ''
);
