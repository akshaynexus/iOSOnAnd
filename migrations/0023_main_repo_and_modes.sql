-- 0023: admin-controlled main repo per device (devices.main_fork_id) and repo
-- execution mode (forks.mode: native | emulator | emu-nativeboot). Additive
-- only, D1-safe.

ALTER TABLE devices ADD COLUMN main_fork_id INTEGER REFERENCES forks(id);
ALTER TABLE forks ADD COLUMN mode TEXT NOT NULL DEFAULT 'native';
CREATE INDEX IF NOT EXISTS idx_devices_main_fork ON devices(main_fork_id);

-- Backfill each existing device's current main repo (upstream/primary first,
-- then standalone/merged, then its own fork) so current main repos stay main.
UPDATE devices
SET main_fork_id = (
  SELECT rd.fork_id
  FROM repo_devices rd
  JOIN forks f ON f.id = rd.fork_id
  WHERE rd.device_slug = devices.slug
  ORDER BY
    CASE f.kind WHEN 'upstream' THEN 0 WHEN 'standalone' THEN 1 ELSE 2 END,
    CASE rd.support WHEN 'primary' THEN 0 WHEN 'merged' THEN 1 WHEN 'ported' THEN 2 ELSE 3 END,
    CASE WHEN f.device_slug = devices.slug THEN 0 ELSE 1 END,
    f.repo
  LIMIT 1
)
WHERE main_fork_id IS NULL;

-- Fallback for devices whose repo is linked only via forks.device_slug.
UPDATE devices
SET main_fork_id = (
  SELECT f.id
  FROM forks f
  WHERE f.device_slug = devices.slug
  ORDER BY
    CASE f.kind WHEN 'upstream' THEN 0 WHEN 'standalone' THEN 1 ELSE 2 END,
    f.id
  LIMIT 1
)
WHERE main_fork_id IS NULL;
