-- 0030: Apple services tracking — two checklist areas (signed-out services vs
-- signed-in Apple Account & App Store) plus a per-device `apple_services`
-- record detailing how Apple ID auth/verification works (fully on device,
-- one-off script/token import, requires a Mac, external server/relay,
-- signed-out only, or not supported) and exact service limitations.
-- Additive only, D1-safe.

INSERT OR IGNORE INTO areas (slug, name, notes, scope)
VALUES (
  'apple-services',
  'Apple services (signed out)',
  'Signed-out browsing and unauthenticated Apple services (App Store catalog, Weather, Apple Music browse, Maps) without Apple Account sign-in',
  'all'
);

INSERT OR IGNORE INTO areas (slug, name, notes, scope)
VALUES (
  'apple-account',
  'Apple Account & App Store',
  'Signed-in Apple Account (Apple ID) / iCloud services, App Store app downloads and installs, Apple Music playback, iMessage and FaceTime',
  'all'
);

CREATE TABLE IF NOT EXISTS apple_services (
  device_slug TEXT PRIMARY KEY REFERENCES devices(slug),
  auth_method TEXT NOT NULL DEFAULT 'unknown',
  signed_out  TEXT NOT NULL DEFAULT '',
  signed_in   TEXT NOT NULL DEFAULT '',
  limitations TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT '',
  os_version  TEXT NOT NULL DEFAULT '',
  who         TEXT NOT NULL DEFAULT '',
  user_id     INTEGER,
  updated     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_apple_services_auth ON apple_services(auth_method);

-- Seed Galaxy S24 Ultra (main device of akshaynexus/OneiOS) when present:
-- signed-out App Store, Weather and Apple Music browsing work, while signed-in
-- Apple Account services and App Store app downloads do not work yet.
INSERT OR IGNORE INTO device_status (device_slug, area_slug, os, os_version, state, detail, source, updated)
SELECT
  's24-ultra',
  'apple-services',
  'ios',
  COALESCE(NULLIF(ios_version, ''), ''),
  'works',
  'Signed-out browsing works for App Store, Weather, and Apple Music catalog; signed-in Apple Account usage, App Store app downloads, and Apple Music playback do not work yet.',
  'https://github.com/akshaynexus/OneiOS',
  strftime('%Y-%m-%d', 'now')
FROM devices
WHERE slug = 's24-ultra';

INSERT OR IGNORE INTO device_status (device_slug, area_slug, os, os_version, state, detail, source, updated)
SELECT
  's24-ultra',
  'apple-account',
  'ios',
  COALESCE(NULLIF(ios_version, ''), ''),
  'broken',
  'Signed-in Apple Account (Apple ID) services, App Store app downloads/installs, and Apple Music playback do not work yet (signed-out browsing is tracked separately under apple-services).',
  'https://github.com/akshaynexus/OneiOS',
  strftime('%Y-%m-%d', 'now')
FROM devices
WHERE slug = 's24-ultra';

INSERT OR IGNORE INTO apple_services (device_slug, auth_method, signed_out, signed_in, limitations, detail, source, os_version, who, updated)
SELECT
  's24-ultra',
  'signed-out-only',
  'App Store browsing, Weather, Apple Music browsing',
  '',
  'Signed-out browsing of App Store, Weather, and Apple Music works, but signed-in Apple Account (Apple ID) services, App Store app downloads, and Apple Music playback do not work yet.',
  'Main device of akshaynexus/OneiOS. Unauthenticated Apple endpoints work on device; Apple Account sign-in and store downloads are not supported yet.',
  'https://github.com/akshaynexus/OneiOS',
  COALESCE(NULLIF(ios_version, ''), ''),
  'migration',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM devices
WHERE slug = 's24-ultra';

INSERT INTO status_history (device_slug, area_slug, os, os_version, old_state, state, detail, source, who, created)
SELECT
  's24-ultra',
  'apple-services',
  'ios',
  COALESCE(NULLIF(ios_version, ''), ''),
  NULL,
  'works',
  'Signed-out browsing works for App Store, Weather, and Apple Music catalog; signed-in Apple Account usage, App Store app downloads, and Apple Music playback do not work yet.',
  'https://github.com/akshaynexus/OneiOS',
  'migration',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM devices
WHERE slug = 's24-ultra'
  AND NOT EXISTS (SELECT 1 FROM status_history WHERE device_slug = 's24-ultra' AND area_slug = 'apple-services' AND os = 'ios');

INSERT INTO status_history (device_slug, area_slug, os, os_version, old_state, state, detail, source, who, created)
SELECT
  's24-ultra',
  'apple-account',
  'ios',
  COALESCE(NULLIF(ios_version, ''), ''),
  NULL,
  'broken',
  'Signed-in Apple Account (Apple ID) services, App Store app downloads/installs, and Apple Music playback do not work yet (signed-out browsing is tracked separately under apple-services).',
  'https://github.com/akshaynexus/OneiOS',
  'migration',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM devices
WHERE slug = 's24-ultra'
  AND NOT EXISTS (SELECT 1 FROM status_history WHERE device_slug = 's24-ultra' AND area_slug = 'apple-account' AND os = 'ios');
