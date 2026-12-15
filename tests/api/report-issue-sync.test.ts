import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { syncLinkedIssues } from '../../src/lib/reportIssueSync';

const repo = 'example/tracker';
const start = new Date('2026-12-01T10:00:00Z');
const next = new Date('2026-12-01T10:10:00Z');

function fixture() {
  const db = new Database(':memory:');
  db.exec(readFileSync(new URL('../../migrations/0026_github_cache.sql', import.meta.url), 'utf8'));
  db.exec(`CREATE TABLE reports (issue_number INTEGER, issue_state TEXT, issue_synced_at TEXT, updated_at TEXT);
           INSERT INTO reports VALUES
            (1, 'open', NULL, 'old'), (1, 'open', NULL, 'old'), (2, 'open', NULL, 'old'),
            (3, 'completed', NULL, 'old'), (NULL, 'unknown', NULL, 'old'),
            (4, 'open', '2026-12-01T10:01:00.000Z', 'newer');`);
  const sync = (get: (url: URL) => Promise<Response>, at = start) => syncLinkedIssues({
    async queryFirst<T>(sql: string, params: unknown[] = []) {
      return db.query(sql).get(...params as string[]) as T | null;
    },
    async exec(sql: string, params: unknown[] = []) {
      db.run(sql, params as string[]);
    },
  }, repo, get, at);
  const states = () => db.query('SELECT issue_state FROM reports ORDER BY rowid').values().flat();
  return { db, sync, states };
}

test('first sync catches historical closures, follows pagination, and ignores PRs and stale writes', async () => {
  const { db, sync, states } = fixture();
  try {
    const pages: string[] = [];
    await sync(async (url) => {
      expect(url.pathname).toBe('/repos/example/tracker/issues');
      expect(url.searchParams.get('state')).toBe('all');
      expect(url.searchParams.has('since')).toBeFalse();
      pages.push(url.searchParams.get('page')!);
      if (pages.length === 1) return Response.json([
        { number: 1, state: 'closed', state_reason: 'completed' },
        { number: 3, state: 'open', pull_request: {} },
        { number: 4, state: 'closed', state_reason: 'completed' },
      ], { headers: { link: '<https://api.github.com/?page=2>; rel="next"' } });
      return Response.json([{ number: 2, state: 'closed', state_reason: 'not_planned' }]);
    });
    expect(pages).toEqual(['1', '2']);
    expect(states()).toEqual(['completed', 'completed', 'closed', 'completed', 'unknown', 'open']);
    await sync(async (url) => {
      expect(url.searchParams.get('since')).toBe('2026-12-01T09:59:00.000Z');
      return Response.json([{ number: 1, state: 'open', state_reason: 'reopened' }]);
    }, next);
    expect(states()).toEqual(['open', 'open', 'closed', 'completed', 'unknown', 'open']);
  } finally {
    db.close();
  }
});

test('rate limits and malformed responses leave the state and successful checkpoint intact', async () => {
  const { db, sync, states } = fixture();
  try {
    await sync(async () => Response.json([{ number: 1, state: 'closed', state_reason: 'completed' }]));
    const before = states();
    await expect(sync(async () => new Response(null, { status: 403 }), next)).rejects.toThrow('403');
    await expect(sync(async () => Response.json([{ number: 1 }]), next)).rejects.toThrow('Invalid');
    expect(states()).toEqual(before);
    expect(db.query('SELECT fetched_at FROM github_cache').get()).toEqual({ fetched_at: start.toISOString() });
    db.run('DELETE FROM reports WHERE issue_number IS NOT NULL');
    await sync(async () => { throw new Error('no linked reports should mean no fetch'); }, next);
  } finally {
    db.close();
  }
});
