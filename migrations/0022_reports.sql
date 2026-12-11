-- 0022: app reports. The OneOS Android app files a OneiOS problem with a log
-- bundle (POST /api/reports): the tracker stores the bundle in R2 (private:
-- never served by the public /media/<key> route, admin-downloadable only
-- through GET /api/reports/{id}/bundle), opens a GitHub issue on
-- akshaynexus/OneiOS with the server-held GITHUB_REPORTS_TOKEN and tracks the
-- issue (reported -> fixed when it is closed as completed). Additive only,
-- D1-safe.
--
-- settings   JSON array of the app's switch lines (allow-listed client-side,
--            capped 64 x 120 characters server-side)
-- redactions JSON object of per-type counts of what the app removed from the
--            bundle before upload, e.g. {"serial": 12, "account": 2}
-- bundle_*   the R2 object key (bucket MEDIA, prefix reports/), its size in
--            bytes and the SHA-256 of the stored (gzip) bytes
-- issue_*    the GitHub issue on akshaynexus/OneiOS and its synced state:
--            open | closed | completed (closed with state_reason completed)
--            | unknown (not created yet, or the last sync failed)
-- key_id, key_prefix
--            the API key that filed the report (api_tokens rowid and prefix);
--            null/session = a logged-in browser user
-- ip_hash    salted SHA-256 of the caller IP, for rate limiting only; the
--            raw IP is never stored

CREATE TABLE IF NOT EXISTS reports (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  device_slug     TEXT REFERENCES devices(slug),
  app_version     TEXT NOT NULL DEFAULT '',
  runtime_version TEXT NOT NULL DEFAULT '',
  device_model    TEXT NOT NULL DEFAULT '',
  works           TEXT NOT NULL DEFAULT '',
  broken          TEXT NOT NULL DEFAULT '',
  changed         TEXT NOT NULL DEFAULT '',
  settings        TEXT NOT NULL DEFAULT '[]',
  bundle_key      TEXT NOT NULL,
  bundle_bytes    INTEGER NOT NULL DEFAULT 0,
  bundle_sha256   TEXT NOT NULL DEFAULT '',
  redactions      TEXT NOT NULL DEFAULT '{}',
  issue_number    INTEGER,
  issue_url       TEXT NOT NULL DEFAULT '',
  issue_state     TEXT NOT NULL DEFAULT 'unknown',
  issue_synced_at TEXT,
  key_id          INTEGER,
  key_prefix      TEXT NOT NULL DEFAULT '',
  ip_hash         TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at);
CREATE INDEX IF NOT EXISTS idx_reports_device ON reports(device_slug, id);
CREATE INDEX IF NOT EXISTS idx_reports_key ON reports(key_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_ip ON reports(ip_hash, created_at);
