-- Request a different main repo for one phone. No grant on the old repo.
CREATE TABLE repo_takeovers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_slug TEXT NOT NULL REFERENCES devices(slug) ON DELETE CASCADE,
  current_fork_id INTEGER NOT NULL REFERENCES forks(id) ON DELETE CASCADE,
  replacement_fork_id INTEGER NOT NULL REFERENCES forks(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','withdrawn')),
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (current_fork_id <> replacement_fork_id)
);
CREATE UNIQUE INDEX idx_takeover_pending ON repo_takeovers(device_slug, replacement_fork_id) WHERE status = 'pending';
CREATE INDEX idx_takeover_status ON repo_takeovers(status, id);

-- Both filing and approving require the SAME selection, an unmaintained
-- incumbent, a linked replacement and a current maintainer of that repo.
CREATE VIEW eligible_takeovers AS
SELECT d.slug AS device_slug, d.main_fork_id AS current_fork_id, rd.fork_id AS replacement_fork_id, rm.user_id
FROM devices d JOIN repo_devices rd ON rd.device_slug = d.slug AND rd.fork_id <> d.main_fork_id
JOIN repo_maintainers rm ON rm.fork_id = rd.fork_id
WHERE NOT EXISTS (SELECT 1 FROM repo_maintainers old WHERE old.fork_id = d.main_fork_id);

-- The approval and the selection are one atomic statement. A direct switch
-- or a competing approval also retires pending requests for the old main.
CREATE TRIGGER approve_takeover AFTER UPDATE OF status ON repo_takeovers
WHEN OLD.status = 'pending' AND NEW.status = 'approved'
BEGIN
  UPDATE devices SET main_fork_id = NEW.replacement_fork_id, updated = NEW.updated
  WHERE slug = NEW.device_slug AND main_fork_id = NEW.current_fork_id;
END;
CREATE TRIGGER retire_takeovers AFTER UPDATE OF main_fork_id ON devices
WHEN OLD.main_fork_id IS NOT NEW.main_fork_id
BEGIN
  UPDATE repo_takeovers SET status = 'rejected', updated = NEW.updated
  WHERE device_slug = NEW.slug AND status = 'pending' AND current_fork_id = OLD.main_fork_id;
END;
