import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.join(import.meta.dir, '..', '..', 'migrations');

function migrateUpTo(db: Database, maxPrefix: string) {
  db.run('PRAGMA foreign_keys = ON');
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql') && f <= maxPrefix)
    .sort();
  for (const file of files) {
    db.exec(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
}

describe('migration 0028_merge_renamed_vios_fork', () => {
  const migration0028 = readFileSync(path.join(MIGRATIONS_DIR, '0028_merge_renamed_vios_fork.sql'), 'utf8');

  test('merges duplicate pre-rename fork #778 into #797 while keeping main_fork_id, claims, lineage and newer progress', () => {
    const db = new Database(':memory:');
    try {
      migrateUpTo(db, '0027_lineage_category.sql');
      db.run(`INSERT INTO users (id, display_name, token_hash, github_id, github_login) VALUES (53, 'hamzaphone34861-ship-it', 'hash-53', 269563705, 'HelloGuyWhoSeesThis')`);
      db.run(`INSERT INTO devices (slug, name) VALUES ('vivo-v50-lite-5g', 'vivo V50 Lite 5G')`);
      db.run(`INSERT INTO forks (id, device_slug, repo, url, best_result, verified, notes, updated, maintainer_user_id, maintainer_since, kind, mode)
              VALUES (450, NULL, 'LittleStar-OuO/UniXNU-tb365fc', 'https://github.com/LittleStar-OuO/UniXNU-tb365fc', '', 'fork-claim', '', '2026-12-01', NULL, NULL, 'upstream', 'native')`);
      db.run(`INSERT INTO forks (id, device_slug, repo, url, best_result, verified, notes, updated, maintainer_user_id, maintainer_since, kind, mode)
              VALUES (778, 'vivo-v50-lite-5g', 'hamzaphone34861-ship-it/viOS', 'https://github.com/HelloGuyWhoSeesThis/viOS', 'old progress', 'fork-claim',
                      'Pre-rename entry. The repo is now HelloGuyWhoSeesThis/viOS and is tracked as fork 797; needs delete.', '2026-12-13T18:14:25.921Z', 53, '2026-12-04T10:34:24.418Z', 'fork', 'native')`);
      db.run(`INSERT INTO forks (id, device_slug, repo, url, best_result, verified, notes, updated, maintainer_user_id, maintainer_since, kind, mode)
              VALUES (797, 'vivo-v50-lite-5g', 'HelloGuyWhoSeesThis/viOS', 'https://github.com/HelloGuyWhoSeesThis/viOS', 'newer progress verified on V2440', 'fork-claim',
                      '', '2026-12-18T20:53:28.604Z', 53, '2026-12-12T15:04:53.085Z', 'fork', 'native')`);
      db.run(`UPDATE devices SET main_fork_id = 778 WHERE slug = 'vivo-v50-lite-5g'`);
      db.run(`INSERT INTO repo_devices (fork_id, device_slug, support, note) VALUES (778, 'vivo-v50-lite-5g', 'claimed', ''), (797, 'vivo-v50-lite-5g', 'claimed', '')`);
      db.run(`INSERT INTO repo_maintainers (fork_id, user_id, since) VALUES (778, 53, '2026-12-04T10:34:24.418Z'), (797, 53, '2026-12-12T15:04:53.085Z')`);
      db.run(`INSERT INTO claims (id, user_id, device_slug, note, status, updated) VALUES (10, 53, 'vivo-v50-lite-5g', 'maintainer of hamzaphone34861-ship-it/viOS (repo claim #1)', 'approved', '2026-12-04')`);
      db.run(`INSERT INTO repo_claims (id, user_id, repo, fork_id, device_slug, method, status, device_claim_id)
              VALUES (1, 53, 'hamzaphone34861-ship-it/viOS', 778, 'vivo-v50-lite-5g', 'owner', 'approved', 10),
                     (2, 53, 'HelloGuyWhoSeesThis/viOS', 797, 'vivo-v50-lite-5g', 'owner', 'approved', NULL)`);
      db.run(`INSERT INTO repo_lineage (repo, fork_id, base, base_fork_id, relation, category, note, source, base_exists)
              VALUES ('hamzaphone34861-ship-it/viOS', 778, 'LittleStar-OuO/UniXNU-tb365fc', 450, 'fork-of', '', '', '', 1),
                     ('HelloGuyWhoSeesThis/viOS', 797, 'LittleStar-OuO/UniXNU-tb365fc', 450, 'fork-of', '', '', '', 1)`);

      db.exec(migration0028);

      expect(db.query('SELECT id FROM forks WHERE id = 778').get()).toBeNull();
      expect(db.query('SELECT id, repo, best_result, notes, maintainer_since FROM forks WHERE id = 797').get()).toEqual({
        id: 797,
        repo: 'HelloGuyWhoSeesThis/viOS',
        best_result: 'newer progress verified on V2440',
        notes: '',
        maintainer_since: '2026-12-04T10:34:24.418Z',
      });
      expect(db.query("SELECT main_fork_id FROM devices WHERE slug = 'vivo-v50-lite-5g'").get()).toEqual({ main_fork_id: 797 });
      expect(db.query("SELECT fork_id, support FROM repo_devices WHERE device_slug = 'vivo-v50-lite-5g'").all()).toEqual([
        { fork_id: 797, support: 'claimed' },
      ]);
      expect(db.query('SELECT fork_id, user_id, since FROM repo_maintainers').all()).toEqual([
        { fork_id: 797, user_id: 53, since: '2026-12-04T10:34:24.418Z' },
      ]);
      expect(db.query('SELECT id, fork_id, repo, device_claim_id FROM repo_claims ORDER BY id').all()).toEqual([
        { id: 1, fork_id: 797, repo: 'HelloGuyWhoSeesThis/viOS', device_claim_id: 10 },
        { id: 2, fork_id: 797, repo: 'HelloGuyWhoSeesThis/viOS', device_claim_id: null },
      ]);
      expect(db.query('SELECT note FROM claims WHERE id = 10').get()).toEqual({
        note: 'maintainer of HelloGuyWhoSeesThis/viOS (repo claim #1)',
      });
      expect(db.query('SELECT repo, fork_id, base, base_fork_id FROM repo_lineage').all()).toEqual([
        { repo: 'HelloGuyWhoSeesThis/viOS', fork_id: 797, base: 'LittleStar-OuO/UniXNU-tb365fc', base_fork_id: 450 },
      ]);
      expect(db.query("SELECT COUNT(*) AS n FROM changelog WHERE summary LIKE '%#778%'").get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });

  test('is a strict no-op when the pair does not match all guards', () => {
    const db = new Database(':memory:');
    try {
      migrateUpTo(db, '0027_lineage_category.sql');
      db.run(`INSERT INTO users (id, display_name, token_hash, github_login) VALUES (53, 'alice', 'hash-53', 'HelloGuyWhoSeesThis')`);
      db.run(`INSERT INTO devices (slug, name) VALUES ('vivo-v50-lite-5g', 'vivo V50 Lite 5G')`);
      db.run(`INSERT INTO forks (id, device_slug, repo, url, notes, maintainer_user_id)
              VALUES (778, 'vivo-v50-lite-5g', 'hamzaphone34861-ship-it/viOS', 'https://github.com/hamzaphone34861-ship-it/viOS', 'separate repo', 53),
                     (797, 'vivo-v50-lite-5g', 'HelloGuyWhoSeesThis/viOS', 'https://github.com/HelloGuyWhoSeesThis/viOS', '', 53)`);
      db.run(`UPDATE devices SET main_fork_id = 778 WHERE slug = 'vivo-v50-lite-5g'`);
      db.run(`INSERT INTO repo_claims (user_id, repo, fork_id, device_slug, method, status)
              VALUES (53, 'hamzaphone34861-ship-it/viOS', 778, 'vivo-v50-lite-5g', 'owner', 'approved'),
                     (53, 'HelloGuyWhoSeesThis/viOS', 797, 'vivo-v50-lite-5g', 'owner', 'approved')`);

      db.exec(migration0028);

      expect(db.query('SELECT id FROM forks ORDER BY id').all()).toEqual([{ id: 778 }, { id: 797 }]);
      expect(db.query("SELECT main_fork_id FROM devices WHERE slug = 'vivo-v50-lite-5g'").get()).toEqual({ main_fork_id: 778 });
    } finally {
      db.close();
    }
  });
});

describe('migration 0029_remove_missing_vios_fork', () => {
  const migration0029 = readFileSync(path.join(MIGRATIONS_DIR, '0029_remove_missing_vios_fork.sql'), 'utf8');

  test('removes missing fork #797 and clears main_fork_id on vivo-v50-lite-5g', () => {
    const db = new Database(':memory:');
    try {
      migrateUpTo(db, '0028_merge_renamed_vios_fork.sql');
      db.run(`INSERT INTO users (id, display_name, token_hash, github_login) VALUES (53, 'hamza', 'hash-53', 'HelloGuyWhoSeesThis')`);
      db.run(`INSERT INTO devices (slug, name) VALUES ('vivo-v50-lite-5g', 'vivo V50 Lite 5G')`);
      db.run(`INSERT INTO forks (id, device_slug, repo, url, maintainer_user_id)
              VALUES (797, 'vivo-v50-lite-5g', 'HelloGuyWhoSeesThis/viOS', 'https://github.com/HelloGuyWhoSeesThis/viOS', 53)`);
      db.run(`UPDATE devices SET main_fork_id = 797 WHERE slug = 'vivo-v50-lite-5g'`);
      db.run(`INSERT INTO repo_devices (fork_id, device_slug, support, note) VALUES (797, 'vivo-v50-lite-5g', 'claimed', '')`);
      db.run(`INSERT INTO repo_maintainers (fork_id, user_id, since) VALUES (797, 53, '2026-12-04')`);
      db.run(`INSERT INTO repo_claims (id, user_id, repo, fork_id, device_slug, method, status)
              VALUES (2, 53, 'HelloGuyWhoSeesThis/viOS', 797, 'vivo-v50-lite-5g', 'owner', 'approved')`);
      db.run(`INSERT INTO repo_lineage (repo, fork_id, base, relation) VALUES ('HelloGuyWhoSeesThis/viOS', 797, 'LittleStar-OuO/UniXNU-tb365fc', 'fork-of')`);

      db.exec(migration0029);

      expect(db.query('SELECT id FROM forks WHERE id = 797').get()).toBeNull();
      expect(db.query("SELECT main_fork_id FROM devices WHERE slug = 'vivo-v50-lite-5g'").get()).toEqual({ main_fork_id: null });
      expect(db.query('SELECT * FROM repo_devices WHERE fork_id = 797').all()).toEqual([]);
      expect(db.query('SELECT * FROM repo_maintainers WHERE fork_id = 797').all()).toEqual([]);
      expect(db.query('SELECT * FROM repo_lineage WHERE fork_id = 797').all()).toEqual([]);
      expect(db.query('SELECT fork_id FROM repo_claims WHERE id = 2').get()).toEqual({ fork_id: null });
      expect(db.query("SELECT COUNT(*) AS n FROM changelog WHERE summary LIKE '%#797%'").get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });

  test('is a strict no-op when fork #797 is a different repo', () => {
    const db = new Database(':memory:');
    try {
      migrateUpTo(db, '0028_merge_renamed_vios_fork.sql');
      db.run(`INSERT INTO devices (slug, name) VALUES ('vivo-v50-lite-5g', 'vivo V50 Lite 5G')`);
      db.run(`INSERT INTO forks (id, device_slug, repo) VALUES (797, 'vivo-v50-lite-5g', 'someone/other-repo')`);
      db.run(`UPDATE devices SET main_fork_id = 797 WHERE slug = 'vivo-v50-lite-5g'`);

      db.exec(migration0029);

      expect(db.query('SELECT id FROM forks WHERE id = 797').get()).toEqual({ id: 797 });
      expect(db.query("SELECT main_fork_id FROM devices WHERE slug = 'vivo-v50-lite-5g'").get()).toEqual({ main_fork_id: 797 });
    } finally {
      db.close();
    }
  });
});
