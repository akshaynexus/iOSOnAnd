-- Only the hash of an anonymous per-incident retry key, never a device ID.
-- Existing reports and manual submissions keep NULL. An atomic insert wins
-- concurrent retries, so only that request can open a GitHub issue.
ALTER TABLE reports ADD COLUMN upgrade_id TEXT;
CREATE UNIQUE INDEX idx_reports_upgrade ON reports(upgrade_id) WHERE upgrade_id IS NOT NULL;
