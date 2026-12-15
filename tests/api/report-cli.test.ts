import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('report-get uses optional auth and report-bundle requires auth and checks the digest', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tracker-report-cli-'));
  const fixture = Buffer.from('local synthetic bundle fixture');
  const hash = createHash('sha256').update(fixture).digest('hex');
  const headersSeen: (string | null)[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const auth = request.headers.get('authorization');
      headersSeen.push(auth);
      if (path === '/api/reports/7') return Response.json({ report: { id: 7 } });
      if (auth !== 'Bearer local-test-only') return new Response('admin only', { status: 401 });
      return new Response(fixture, {
        headers: {
          'content-type': 'application/zip',
          'x-bundle-sha256': path === '/api/reports/7/bundle' ? hash : '0'.repeat(64),
        },
      });
    },
  });
  const env = { PATH: process.env.PATH, HOME: home };
  const cli = (args: string[], token?: string) =>
    run('node', ['cli.mjs', '--url', server.url.origin, ...args], {
      env: token ? { ...env, TRACKER_TOKEN: token } : env,
    });
  try {
    expect(JSON.parse((await cli(['report-get', '7'])).stdout).report.id).toBe(7);
    expect(JSON.parse((await cli(['report-get', '7'], 'local-test-only')).stdout).report.id).toBe(7);
    const out = join(home, 'report.zip');
    await expect(cli(['report-bundle', '7', '--out', out])).rejects.toThrow('not logged in');
    expect(JSON.parse((await cli(['report-bundle', '7', '--out', out], 'local-test-only')).stdout).sha256).toBe(hash);
    expect(await readFile(out)).toEqual(fixture);
    await expect(cli(['report-bundle', '8', '--out', out], 'local-test-only')).rejects.toThrow('SHA-256 mismatch');
    expect(await readFile(out)).toEqual(fixture);
    expect(headersSeen).toEqual([null, 'Bearer local-test-only', 'Bearer local-test-only', 'Bearer local-test-only']);
  } finally {
    server.stop(true);
    await rm(home, { recursive: true, force: true });
  }
});
