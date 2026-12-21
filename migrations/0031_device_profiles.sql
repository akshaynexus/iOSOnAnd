-- 0031: private, admin-only OneOS device profile & session info submissions.
--
-- Submitted either standalone via POST /api/device-profiles (raw redacted ZIP +
-- X-OneiOS-Profile header + PoW attestation) or as a private sidecar on
-- POST /api/reports (linked by report_id, never exposed publicly or in GitHub
-- issues). Additive only, D1-safe.

CREATE TABLE IF NOT EXISTS device_profile_submissions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id         INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL DEFAULT 'session_profile',
  device_slug       TEXT REFERENCES devices(slug) ON DELETE SET NULL,
  device_model      TEXT NOT NULL DEFAULT '',
  app_version       TEXT NOT NULL DEFAULT '',
  runtime_version   TEXT NOT NULL DEFAULT '',
  runtime_engine    TEXT NOT NULL DEFAULT '',
  form_factor       TEXT NOT NULL DEFAULT '',
  matched_base      TEXT NOT NULL DEFAULT '',
  soc               TEXT NOT NULL DEFAULT '',
  device_fp         TEXT NOT NULL DEFAULT '',
  boot_verified     INTEGER NOT NULL DEFAULT 0,
  returned_cleanly  INTEGER NOT NULL DEFAULT 0,
  profile_info      TEXT NOT NULL DEFAULT '{}',
  session_info      TEXT NOT NULL DEFAULT '{}',
  log_verification  TEXT NOT NULL DEFAULT '{}',
  redactions        TEXT NOT NULL DEFAULT '{}',
  bundle_key        TEXT NOT NULL DEFAULT '',
  bundle_bytes      INTEGER NOT NULL DEFAULT 0,
  bundle_sha256     TEXT NOT NULL DEFAULT '',
  key_id            INTEGER,
  key_prefix        TEXT NOT NULL DEFAULT '',
  ip_hash           TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_device_profiles_created ON device_profile_submissions(created_at);
CREATE INDEX IF NOT EXISTS idx_device_profiles_report ON device_profile_submissions(report_id);
CREATE INDEX IF NOT EXISTS idx_device_profiles_filters ON device_profile_submissions(kind, boot_verified, form_factor, matched_base);
CREATE INDEX IF NOT EXISTS idx_device_profiles_device_fp ON device_profile_submissions(device_fp, created_at);
CREATE INDEX IF NOT EXISTS idx_device_profiles_key ON device_profile_submissions(key_id, created_at);
CREATE INDEX IF NOT EXISTS idx_device_profiles_ip ON device_profile_submissions(ip_hash, created_at);
