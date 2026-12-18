import server from '@tanstack/react-start/server-entry';
import { syncReportIssues } from './lib/reports';

declare const __BUILD_ID__: string | undefined;
const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
const EDGE_FRESH_MS = 30_000;
const EDGE_MAX_AGE_S = 300;
const CACHE_PREFIXES = ['/device/', '/reports', '/docs', '/u/'];
const CACHE_EXACT = new Set(['/', '/stats', '/projects', '/api-reference']);

function isCacheablePublicHtml(request: Request, url: URL): boolean {
  if (request.method !== 'GET') return false;
  if (request.headers.has('authorization')) return false;
  const cookie = request.headers.get('cookie') || '';
  if (cookie.includes('ion_session=')) return false;
  const accept = request.headers.get('accept') || '';
  if (accept && !accept.includes('text/html') && !accept.includes('*/*')) return false;
  const p = url.pathname;
  if (p === '/' && url.searchParams.has('q')) return false;
  if (CACHE_EXACT.has(p)) return true;
  return CACHE_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix));
}

function withClientHeaders(res: Response, status: 'HIT' | 'STALE' | 'MISS'): Response {
  const headers = new Headers(res.headers);
  headers.delete('x-cached-at');
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  headers.set('x-edge-cache', status);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function toCacheEntry(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('cache-control', `public, max-age=${EDGE_MAX_AGE_S}`);
  headers.set('x-cached-at', String(Date.now()));
  headers.delete('set-cookie');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function withCssPreloadHeader(res: Response): Promise<Response> {
  const html = await res.text();
  const headers = new Headers(res.headers);
  const head = html.slice(0, 4096);
  const links: string[] = [];
  for (const m of head.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["'](\/assets\/[^"']+\.css)["']/gi)) {
    links.push(`<${m[1]}>; rel=preload; as=style`);
  }
  if (links.length) headers.set('link', links.join(', '));
  return new Response(html, { status: res.status, statusText: res.statusText, headers });
}

function canStore(res: Response): boolean {
  if (res.status !== 200) return false;
  if (res.headers.has('set-cookie')) return false;
  const ct = res.headers.get('content-type') || '';
  return ct.includes('text/html');
}

export default {
  async fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
    if (!cache || !isCacheablePublicHtml(request, url)) {
      return server.fetch(request);
    }

    const keyUrl = new URL(url.toString());
    keyUrl.searchParams.set('__v', BUILD_ID);
    const cacheKey = new Request(keyUrl.toString(), { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) {
      const cachedAt = Number(cached.headers.get('x-cached-at') || 0);
      const isStale = !cachedAt || Date.now() - cachedAt > EDGE_FRESH_MS;
      if (isStale) {
        ctx.waitUntil(
          (async () => {
            try {
              const fresh = await server.fetch(new Request(url.toString(), { method: 'GET', headers: { accept: 'text/html' } }));
              if (canStore(fresh)) {
                const hinted = await withCssPreloadHeader(fresh);
                await cache.put(cacheKey, toCacheEntry(hinted));
              }
            } catch {
              /* keep serving cached copy until next refresh */
            }
          })(),
        );
      }
      return withClientHeaders(cached, isStale ? 'STALE' : 'HIT');
    }

    const fresh = await server.fetch(request);
    if (canStore(fresh)) {
      const hinted = await withCssPreloadHeader(fresh);
      ctx.waitUntil(cache.put(cacheKey, toCacheEntry(hinted.clone())));
      return withClientHeaders(hinted, 'MISS');
    }
    return fresh;
  },
  async scheduled() {
    await syncReportIssues();
  },
};
