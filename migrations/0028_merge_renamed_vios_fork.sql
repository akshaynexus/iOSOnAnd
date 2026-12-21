-- 0028: repair the pre-rename duplicate on vivo-v50-lite-5g (issue #4).
--
-- Before in-place repo renames existed, renaming hamzaphone34861-ship-it/viOS
-- to HelloGuyWhoSeesThis/viOS left fork #778 pinned as devices.main_fork_id
-- while fork #797 carried the renamed repo and newer progress report.
--
-- Every statement is guarded so this migration only acts when both #778 and
-- #797 exist on vivo-v50-lite-5g with approved owner claims from the same
-- maintainer and #778 explicitly names fork 797 as its replacement. On any
-- other database (local dev, fresh installs, tests) it is a strict no-op.

-- Preserve the earlier maintainer_since on #797 while keeping #797's newer fields.
UPDATE forks
SET maintainer_since = COALESCE(
  (SELECT MIN(f.maintainer_since) FROM forks f WHERE f.id IN (778, 797) AND NULLIF(f.maintainer_since, '') IS NOT NULL),
  maintainer_since
)
WHERE id = 797
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Move devices.main_fork_id from #778 to #797.
UPDATE devices
SET main_fork_id = 797
WHERE main_fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Merge repo_devices from #778 into #797 and clear #778 rows.
INSERT OR IGNORE INTO repo_devices (fork_id, device_slug, support, via_fork_id, note, updated)
SELECT 797, rd.device_slug, rd.support, CASE WHEN rd.via_fork_id = 778 THEN 797 ELSE rd.via_fork_id END, rd.note, rd.updated
FROM repo_devices rd
WHERE rd.fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE repo_devices
SET via_fork_id = 797
WHERE via_fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

DELETE FROM repo_devices
WHERE fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Merge repo_lineage (both outgoing and incoming edges) from #778 into #797.
INSERT OR IGNORE INTO repo_lineage (repo, fork_id, base, base_fork_id, relation, category, note, source, base_exists)
SELECT 'HelloGuyWhoSeesThis/viOS', 797, rl.base, rl.base_fork_id, rl.relation, rl.category, rl.note, rl.source, rl.base_exists
FROM repo_lineage rl
WHERE rl.fork_id = 778
  AND rl.base != 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

DELETE FROM repo_lineage
WHERE fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

DELETE FROM repo_lineage
WHERE base_fork_id = 778
  AND EXISTS (
    SELECT 1 FROM repo_lineage cur
    WHERE cur.repo = repo_lineage.repo
      AND cur.relation = repo_lineage.relation
      AND cur.base = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
  )
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE repo_lineage
SET base = 'HelloGuyWhoSeesThis/viOS', base_fork_id = 797, base_exists = 1
WHERE base_fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Merge repo_maintainers from #778 into #797 (preserving the earliest `since`).
INSERT OR IGNORE INTO repo_maintainers (fork_id, user_id, since, added_by)
SELECT 797, rm.user_id, rm.since, rm.added_by
FROM repo_maintainers rm
WHERE rm.fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE repo_maintainers
SET since = (
  SELECT MIN(rm2.since) FROM repo_maintainers rm2
  WHERE rm2.fork_id IN (778, 797) AND rm2.user_id = repo_maintainers.user_id
)
WHERE fork_id = 797
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

DELETE FROM repo_maintainers
WHERE fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Reassign media, device-claim notes, and porting records referencing #778.
UPDATE media
SET fork_id = 797
WHERE fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE claims
SET note = 'maintainer of HelloGuyWhoSeesThis/viOS (supported phone)'
WHERE note = 'maintainer of hamzaphone34861-ship-it/viOS (supported phone)'
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE claims
SET note = REPLACE(note, 'maintainer of hamzaphone34861-ship-it/viOS (', 'maintainer of HelloGuyWhoSeesThis/viOS (')
WHERE id IN (SELECT device_claim_id FROM repo_claims WHERE fork_id = 778 AND device_claim_id IS NOT NULL)
  AND INSTR(note, 'maintainer of hamzaphone34861-ship-it/viOS (') = 1
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE porting_records
SET repo = 'HelloGuyWhoSeesThis/viOS'
WHERE repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Record the repair in the changelog before moving repo_claims and deleting #778.
INSERT INTO changelog (who, summary)
SELECT 'migration', 'merged duplicate pre-rename fork #778 (hamzaphone34861-ship-it/viOS) into #797 (HelloGuyWhoSeesThis/viOS) on vivo-v50-lite-5g'
WHERE EXISTS (
  SELECT 1
  FROM forks f_old
  JOIN forks f_new ON f_new.id = 797
  WHERE f_old.id = 778
    AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
    AND f_old.device_slug = 'vivo-v50-lite-5g'
    AND f_old.notes LIKE '%fork 797%'
    AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
    AND f_new.device_slug = 'vivo-v50-lite-5g'
    AND f_old.maintainer_user_id IS NOT NULL
    AND f_old.maintainer_user_id = f_new.maintainer_user_id
    AND EXISTS (
      SELECT 1 FROM repo_claims rc_old
      WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
        AND rc_old.method = 'owner' AND rc_old.status = 'approved'
    )
    AND EXISTS (
      SELECT 1 FROM repo_claims rc_new
      WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
        AND rc_new.method = 'owner' AND rc_new.status = 'approved'
    )
);

-- Move #778's repo_claims (including its device_claim_id link) onto #797.
DELETE FROM repo_claims
WHERE fork_id = 778
  AND status = 'pending'
  AND user_id IN (SELECT user_id FROM repo_claims WHERE fork_id = 797 AND status = 'pending')
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

UPDATE repo_claims
SET fork_id = 797, repo = 'HelloGuyWhoSeesThis/viOS'
WHERE fork_id = 778
  AND EXISTS (
    SELECT 1
    FROM forks f_old
    JOIN forks f_new ON f_new.id = 797
    WHERE f_old.id = 778
      AND f_old.repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
      AND f_old.device_slug = 'vivo-v50-lite-5g'
      AND f_old.notes LIKE '%fork 797%'
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_old.maintainer_user_id IS NOT NULL
      AND f_old.maintainer_user_id = f_new.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_old
        WHERE rc_old.fork_id = 778 AND rc_old.user_id = f_old.maintainer_user_id
          AND rc_old.method = 'owner' AND rc_old.status = 'approved'
      )
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  );

-- Remove the stale pre-rename fork #778 once every reference has moved to #797.
DELETE FROM forks
WHERE id = 778
  AND repo = 'hamzaphone34861-ship-it/viOS' COLLATE NOCASE
  AND device_slug = 'vivo-v50-lite-5g'
  AND notes LIKE '%fork 797%'
  AND EXISTS (
    SELECT 1 FROM forks f_new
    WHERE f_new.id = 797
      AND f_new.repo = 'HelloGuyWhoSeesThis/viOS' COLLATE NOCASE
      AND f_new.device_slug = 'vivo-v50-lite-5g'
      AND f_new.maintainer_user_id IS NOT NULL
      AND f_new.maintainer_user_id = forks.maintainer_user_id
      AND EXISTS (
        SELECT 1 FROM repo_claims rc_new
        WHERE rc_new.fork_id = 797 AND rc_new.user_id = f_new.maintainer_user_id
          AND rc_new.method = 'owner' AND rc_new.status = 'approved'
      )
  )
  AND NOT EXISTS (SELECT 1 FROM devices WHERE main_fork_id = 778)
  AND NOT EXISTS (SELECT 1 FROM repo_devices WHERE fork_id = 778 OR via_fork_id = 778)
  AND NOT EXISTS (SELECT 1 FROM repo_lineage WHERE fork_id = 778 OR base_fork_id = 778)
  AND NOT EXISTS (SELECT 1 FROM repo_maintainers WHERE fork_id = 778)
  AND NOT EXISTS (SELECT 1 FROM repo_claims WHERE fork_id = 778)
  AND NOT EXISTS (SELECT 1 FROM media WHERE fork_id = 778);
