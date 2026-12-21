-- 0029: remove missing repo fork #797 (HelloGuyWhoSeesThis/viOS) from
-- vivo-v50-lite-5g and clear devices.main_fork_id. The GitHub repository
-- returns 404 (deleted or private).
--
-- Every statement is guarded so this migration only acts when fork #797 is
-- HelloGuyWhoSeesThis/viOS on vivo-v50-lite-5g; on any other database it is
-- a strict no-op.

UPDATE devices
SET main_fork_id = NULL
WHERE main_fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

DELETE FROM repo_devices
WHERE fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

UPDATE repo_devices
SET via_fork_id = NULL
WHERE via_fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

DELETE FROM repo_lineage
WHERE fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

UPDATE repo_lineage
SET base_fork_id = NULL, base_exists = 0
WHERE base_fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

UPDATE repo_claims
SET fork_id = NULL
WHERE fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

UPDATE media
SET fork_id = NULL
WHERE fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

DELETE FROM repo_maintainers
WHERE fork_id = 797
  AND EXISTS (
    SELECT 1 FROM forks
    WHERE id = 797
      AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND device_slug = 'vivo-v50-lite-5g'
  );

INSERT INTO changelog (who, summary)
SELECT 'migration', 'removed missing repo fork #797 (HelloGuyWhoSeesThis/viOS) from vivo-v50-lite-5g'
WHERE EXISTS (
  SELECT 1 FROM forks
  WHERE id = 797
    AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
    AND device_slug = 'vivo-v50-lite-5g'
);

DELETE FROM forks
WHERE id = 797
  AND repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
  AND device_slug = 'vivo-v50-lite-5g'
  AND NOT EXISTS (SELECT 1 FROM devices WHERE main_fork_id = 797)
  AND NOT EXISTS (SELECT 1 FROM repo_devices WHERE fork_id = 797 OR via_fork_id = 797)
  AND NOT EXISTS (SELECT 1 FROM repo_lineage WHERE fork_id = 797 OR base_fork_id = 797)
  AND NOT EXISTS (SELECT 1 FROM repo_maintainers WHERE fork_id = 797)
  AND NOT EXISTS (SELECT 1 FROM repo_claims WHERE fork_id = 797)
  AND NOT EXISTS (SELECT 1 FROM media WHERE fork_id = 797);
