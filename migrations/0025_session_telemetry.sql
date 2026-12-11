-- 0025: opt-in session performance telemetry from the OneOS app (POST
-- /api/telemetry). One row per finished OneiOS session the user chose to
-- share: the aggregate FPS / temperature / battery / fault summary that
-- `oneios-tool serve report-attest` extracts from the redacted xnuhost.log.
-- Unlike app reports there is no log bundle, no free text and no GitHub issue:
-- it exists so the developers can see how the runtime performs per phone and
-- per runtime version. Every row carries a PoW attestation (the same signed
-- single-use challenge as reports, GET /api/reports/challenge) bound to the
-- metrics' SHA-256. Additive only, D1-safe.
--
-- metrics_sha256  SHA-256 of the metrics JSON as sent; with device_fp it is
--                 the dedupe key (the app re-sending the same session is a
--                 no-op 200, not a second row)
-- device_fp       the anonymous per-device fingerprint from the attestation
-- key_id, key_prefix, ip_hash  as on reports (rate limiting only)

CREATE TABLE IF NOT EXISTS telemetry (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  device_slug     TEXT REFERENCES devices(slug),
  device_model    TEXT NOT NULL DEFAULT '',
  app_version     TEXT NOT NULL DEFAULT '',
  runtime_version TEXT NOT NULL DEFAULT '',
  settings        TEXT NOT NULL DEFAULT '[]',
  metrics         TEXT NOT NULL DEFAULT '{}',
  metrics_sha256  TEXT NOT NULL,
  device_fp       TEXT NOT NULL,
  key_id          INTEGER,
  key_prefix      TEXT NOT NULL DEFAULT '',
  ip_hash         TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_telemetry_dedupe ON telemetry(device_fp, metrics_sha256);
CREATE INDEX IF NOT EXISTS idx_telemetry_device ON telemetry(device_slug, created_at);
CREATE INDEX IF NOT EXISTS idx_telemetry_fp ON telemetry(device_fp, created_at);
CREATE INDEX IF NOT EXISTS idx_telemetry_ip ON telemetry(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_telemetry_key ON telemetry(key_id, created_at);
