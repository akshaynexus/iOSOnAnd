-- A result belongs to one phone and one repo. NULL is the old phone-only
-- scope for phones that have no main repo. Renames keep the same fork id.
-- Some ports already documented an active project before they could change
-- the selected repo (#8). Honour that explicit, linked name for the import.
CREATE TABLE initial_result_owner AS
SELECT d.slug, COALESCE((
  SELECT rd.fork_id FROM repo_devices rd JOIN forks f ON f.id = rd.fork_id
  WHERE rd.device_slug = d.slug
    AND instr(lower(trim(d.notes)) || ' ', 'active project: ' || lower(f.repo) || ' ') = 1
), d.main_fork_id) AS fork_id FROM devices d;

CREATE TABLE repo_results (
  device_slug TEXT NOT NULL REFERENCES devices(slug) ON DELETE CASCADE,
  fork_id INTEGER NOT NULL REFERENCES forks(id) ON DELETE CASCADE,
  status TEXT, best_result TEXT, notes TEXT,
  ios_version TEXT, macos_version TEXT, tvos_version TEXT, updated TEXT NOT NULL,
  PRIMARY KEY(device_slug, fork_id)
);
INSERT INTO repo_results
SELECT d.slug, o.fork_id, d.status, d.best_result, d.notes, d.ios_version, d.macos_version, d.tvos_version, d.updated
FROM devices d JOIN initial_result_owner o ON o.slug = d.slug WHERE o.fork_id IS NOT NULL;
-- Clearing a selection must not resurrect a copy of the old main's results.
UPDATE devices SET status = 'unknown', best_result = '', notes = '', ios_version = '', macos_version = '', tvos_version = ''
WHERE slug IN (SELECT slug FROM initial_result_owner WHERE fork_id IS NOT NULL);

CREATE TABLE scoped_status (
  device_slug TEXT NOT NULL REFERENCES devices(slug) ON DELETE CASCADE,
  area_slug TEXT NOT NULL REFERENCES areas(slug),
  os TEXT NOT NULL DEFAULT 'ios', os_version TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'unknown', detail TEXT DEFAULT '', source TEXT DEFAULT '',
  updated TEXT DEFAULT (strftime('%Y-%m-%d','now')),
  fork_id INTEGER REFERENCES forks(id) ON DELETE CASCADE
);
INSERT INTO scoped_status SELECT s.*, o.fork_id FROM device_status s JOIN initial_result_owner o ON o.slug = s.device_slug;
DROP TABLE device_status;
ALTER TABLE scoped_status RENAME TO device_status;
CREATE UNIQUE INDEX idx_status_scope ON device_status(device_slug, area_slug, os, COALESCE(fork_id, 0));
CREATE INDEX idx_device_status_area ON device_status(area_slug);
CREATE INDEX idx_device_status_os ON device_status(os);

ALTER TABLE status_history ADD COLUMN fork_id INTEGER;
UPDATE status_history SET fork_id = (SELECT fork_id FROM initial_result_owner WHERE slug = device_slug);
CREATE INDEX idx_history_scope ON status_history(device_slug, fork_id, id);
ALTER TABLE device_features ADD COLUMN fork_id INTEGER REFERENCES forks(id) ON DELETE CASCADE;
UPDATE device_features SET fork_id = (SELECT fork_id FROM initial_result_owner WHERE slug = device_slug);
ALTER TABLE gpu_issues ADD COLUMN fork_id INTEGER REFERENCES forks(id) ON DELETE CASCADE;
UPDATE gpu_issues SET fork_id = (SELECT fork_id FROM initial_result_owner WHERE slug = device_slug);

CREATE TABLE scoped_gpu (
  device_slug TEXT NOT NULL REFERENCES devices(slug) ON DELETE CASCADE,
  method TEXT NOT NULL DEFAULT 'unknown', stack TEXT NOT NULL DEFAULT '',
  fps_low INTEGER, fps_high INTEGER, fps_note TEXT NOT NULL DEFAULT '', repos TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', os_version TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '', user_id INTEGER, updated TEXT NOT NULL,
  fork_id INTEGER REFERENCES forks(id) ON DELETE CASCADE
);
INSERT INTO scoped_gpu SELECT g.*, o.fork_id FROM gpu_accel g JOIN initial_result_owner o ON o.slug = g.device_slug;
DROP TABLE gpu_accel;
ALTER TABLE scoped_gpu RENAME TO gpu_accel;
CREATE UNIQUE INDEX idx_gpu_scope ON gpu_accel(device_slug, COALESCE(fork_id, 0));
CREATE INDEX idx_gpu_accel_method ON gpu_accel(method);

CREATE TABLE scoped_apple (
  device_slug TEXT NOT NULL REFERENCES devices(slug) ON DELETE CASCADE,
  auth_method TEXT NOT NULL DEFAULT 'unknown', signed_out TEXT NOT NULL DEFAULT '',
  signed_in TEXT NOT NULL DEFAULT '', limitations TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', os_version TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL DEFAULT '', user_id INTEGER, updated TEXT NOT NULL,
  fork_id INTEGER REFERENCES forks(id) ON DELETE CASCADE
);
INSERT INTO scoped_apple SELECT a.*, o.fork_id FROM apple_services a JOIN initial_result_owner o ON o.slug = a.device_slug;
DROP TABLE apple_services;
ALTER TABLE scoped_apple RENAME TO apple_services;
CREATE UNIQUE INDEX idx_apple_scope ON apple_services(device_slug, COALESCE(fork_id, 0));
CREATE INDEX idx_apple_services_auth ON apple_services(auth_method);
DROP TABLE initial_result_owner;

-- Default readers use the same selection, including the dashboard and stats.
CREATE VIEW main_device_status AS SELECT s.* FROM device_status s JOIN devices d
  ON d.slug = s.device_slug AND s.fork_id IS d.main_fork_id;
CREATE VIEW main_device_features AS SELECT s.* FROM device_features s JOIN devices d
  ON d.slug = s.device_slug AND s.fork_id IS d.main_fork_id;
CREATE VIEW main_gpu_accel AS SELECT s.* FROM gpu_accel s JOIN devices d
  ON d.slug = s.device_slug AND s.fork_id IS d.main_fork_id;
CREATE VIEW main_gpu_issues AS SELECT s.* FROM gpu_issues s JOIN devices d
  ON d.slug = s.device_slug AND s.fork_id IS d.main_fork_id;
CREATE VIEW main_apple_services AS SELECT s.* FROM apple_services s JOIN devices d
  ON d.slug = s.device_slug AND s.fork_id IS d.main_fork_id;

CREATE VIEW device_results AS
SELECT d.slug, d.name, d.model, d.soc, d.gpu, d.repo_kind, d.base,
       d.image_url, d.image_credit, d.image_license, d.image_source_url, d.main_fork_id,
       link.fork_id AS result_fork_id, f.repo AS result_repo,
       CASE WHEN link.fork_id IS NULL THEN d.status ELSE COALESCE(r.status, 'unknown') END AS status,
       CASE WHEN link.fork_id IS NULL THEN d.best_result
            ELSE COALESCE(r.best_result, CASE WHEN f.device_slug = d.slug THEN f.best_result END, '') END AS best_result,
       CASE WHEN link.fork_id IS NULL THEN d.notes ELSE COALESCE(r.notes, '') END AS notes,
       CASE WHEN link.fork_id IS NULL THEN d.ios_version ELSE COALESCE(r.ios_version, '') END AS ios_version,
       CASE WHEN link.fork_id IS NULL THEN d.macos_version ELSE COALESCE(r.macos_version, '') END AS macos_version,
       CASE WHEN link.fork_id IS NULL THEN d.tvos_version ELSE COALESCE(r.tvos_version, '') END AS tvos_version,
       CASE WHEN link.fork_id IS d.main_fork_id THEN max(d.updated, COALESCE(r.updated, ''))
            ELSE COALESCE(r.updated, f.updated) END AS updated
FROM devices d JOIN (
  SELECT slug, main_fork_id AS fork_id FROM devices
  UNION ALL
  SELECT rd.device_slug, rd.fork_id FROM repo_devices rd JOIN devices dv ON dv.slug = rd.device_slug
  WHERE rd.fork_id IS NOT dv.main_fork_id
) link ON link.slug = d.slug
LEFT JOIN forks f ON f.id = link.fork_id
LEFT JOIN repo_results r ON r.device_slug = d.slug AND r.fork_id = link.fork_id;
CREATE VIEW main_devices AS SELECT * FROM device_results WHERE result_fork_id IS main_fork_id;
