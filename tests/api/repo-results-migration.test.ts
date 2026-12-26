import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.join(import.meta.dir, '../../migrations');

test('legacy evidence follows the named active project, otherwise main or the phone alone', () => {
  const db = new Database(':memory:');
  try {
    db.run('PRAGMA foreign_keys = ON');
    for (const f of readdirSync(dir).filter(f => f.endsWith('.sql') && f < '0032').sort()) {
      db.exec(readFileSync(path.join(dir, f), 'utf8'));
    }
    db.exec(`
      INSERT INTO areas (slug, name) VALUES ('example', 'Example');
      INSERT INTO devices (slug, name, status, best_result, notes, ios_version) VALUES
        ('active','Active','works','Boots','Active project: New/Port (hardware tests)','iOS 18'),
        ('regular','Regular','broken','Black screen','Active project: new/port-unlinked per maintainer','iOS 17'),
        ('alone','Alone','in-progress','Early boot','','iOS 16');
      INSERT INTO forks (id, repo, url) VALUES (1,'old/port',''), (2,'new/port','');
      INSERT INTO repo_devices (device_slug, fork_id, support)
        SELECT d.slug, f.id, 'claimed' FROM devices d CROSS JOIN forks f WHERE d.slug IN ('active', 'regular');
      UPDATE devices SET main_fork_id = 1 WHERE slug IN ('active','regular');
      INSERT INTO device_status (device_slug, area_slug, state, detail, source)
        SELECT slug, 'example', status, best_result, 'fixture' FROM devices WHERE slug IN ('active','regular','alone');
      INSERT INTO status_history (device_slug, area_slug, state, created)
        SELECT device_slug, area_slug, state, '2026-01-01' FROM device_status WHERE area_slug = 'example';
      INSERT INTO apple_services (device_slug, auth_method, updated) VALUES ('active', 'on-device', '2026-01-01');
      INSERT INTO gpu_accel (device_slug, method, updated) VALUES ('active','gles','2026-01-01');
      INSERT INTO gpu_issues (device_slug, title, created, updated) VALUES ('active','Example','2026-01-01','2026-01-01');
      INSERT INTO device_features (device_slug, name, created, updated) VALUES ('active','Example','2026-01-01','2026-01-01');
    `);
    db.exec(readFileSync(path.join(dir, '0032_repo_results.sql'), 'utf8'));
    db.exec(readFileSync(path.join(dir, '0033_repo_takeovers.sql'), 'utf8'));
    expect(db.query("SELECT main_fork_id, status, ios_version FROM main_devices WHERE slug='active'").get())
      .toEqual({ main_fork_id: 1, status: 'unknown', ios_version: '' });
    expect(db.query("SELECT status, result_fork_id FROM main_devices WHERE slug='regular'").get())
      .toEqual({ status: 'broken', result_fork_id: 1 });
    expect(db.query("SELECT status, result_fork_id FROM main_devices WHERE slug='alone'").get())
      .toEqual({ status: 'in-progress', result_fork_id: null });
    for (const table of ['device_status', 'status_history', 'apple_services', 'gpu_accel', 'gpu_issues', 'device_features']) {
      expect(db.query(`SELECT fork_id FROM ${table} WHERE device_slug='active'`).all()).toEqual([{ fork_id: 2 }]);
    }
    expect(db.query("SELECT * FROM main_device_status WHERE device_slug='active'").all()).toHaveLength(0);
    db.run("UPDATE devices SET main_fork_id = 2 WHERE slug='active'");
    expect(db.query("SELECT status, ios_version FROM main_devices WHERE slug='active'").get()).toEqual({ status: 'works', ios_version: 'iOS 18' });
    expect(db.query("SELECT state FROM main_device_status WHERE device_slug='active'").get()).toEqual({ state: 'works' });
    db.run("UPDATE devices SET main_fork_id = NULL WHERE slug='active'");
    expect(db.query("SELECT status, best_result FROM main_devices WHERE slug='active'").get()).toEqual({ status: 'unknown', best_result: '' });
    expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    db.close();
  }
});
