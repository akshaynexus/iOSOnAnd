-- 0024: structured session telemetry (FPS, temperature, battery discharge,
-- faults) and cryptographic anti-spam attestation (single-use PoW nonces +
-- anonymous per-device fingerprint) on app reports. Additive only, D1-safe.

ALTER TABLE reports ADD COLUMN metrics TEXT NOT NULL DEFAULT '{}';
ALTER TABLE reports ADD COLUMN device_fp TEXT NOT NULL DEFAULT '';
ALTER TABLE reports ADD COLUMN attested INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS report_nonces (
  nonce   TEXT PRIMARY KEY,
  used_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_reports_device_fp ON reports(device_fp, created_at);
CREATE INDEX IF NOT EXISTS idx_report_nonces_used ON report_nonces(used_at);
