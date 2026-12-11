// src/lib/releaseCounts.ts — the OneiOS release download counts as the
// tracker shows them (GET /api/telemetry/stats): GitHub's release list reduced
// to per-release counts per asset kind (APK, runtime package, oneios-tool,
// other; checksums and signatures are not downloads). Pure and
// dependency-free so tests/api/unit.test.ts can import it; the fetch and the
// D1 cache are in src/lib/telemetryStats.ts.

export interface ReleaseDownloads {
  tag: string;
  name: string;
  url: string;
  published_at: string;
  prerelease: boolean;
  apk: number;
  runtime: number;
  tool: number;
  other: number;
  total: number;
}

/** Which kind of download a release asset is; checksums are not downloads (null). */
export function assetKind(name: string): 'apk' | 'runtime' | 'tool' | 'other' | null {
  const s = name.toLowerCase();
  if (/\.(sha256|sha512|sig|asc|md5)$/.test(s)) return null;
  if (s.endsWith('.apk')) return 'apk';
  if (s.startsWith('oneios-runtime')) return 'runtime';
  if (s.startsWith('oneios-tool')) return 'tool';
  return 'other';
}

/** GitHub's release list reduced to the counts the tracker shows. */
export function summarizeReleases(list: unknown): ReleaseDownloads[] {
  if (!Array.isArray(list)) return [];
  const out: ReleaseDownloads[] = [];
  for (const rel of list as Array<Record<string, any>>) {
    if (!rel || typeof rel !== 'object' || rel.draft) continue;
    const r: ReleaseDownloads = {
      tag: String(rel.tag_name ?? ''),
      name: String(rel.name || rel.tag_name || ''),
      url: typeof rel.html_url === 'string' && rel.html_url.startsWith('https://github.com/') ? rel.html_url : '',
      published_at: String(rel.published_at ?? rel.created_at ?? ''),
      prerelease: Boolean(rel.prerelease),
      apk: 0,
      runtime: 0,
      tool: 0,
      other: 0,
      total: 0,
    };
    for (const a of Array.isArray(rel.assets) ? rel.assets : []) {
      const kind = assetKind(String(a?.name ?? ''));
      const c = Number(a?.download_count ?? 0) || 0;
      if (!kind) continue;
      r[kind] += c;
      r.total += c;
    }
    out.push(r);
  }
  return out.sort((a, b) => b.published_at.localeCompare(a.published_at));
}

/** The stored summary read back; anything malformed is dropped. */
export function parseCachedReleases(list: unknown): ReleaseDownloads[] {
  if (!Array.isArray(list)) return [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return list
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { tag?: unknown }).tag === 'string')
    .map((r) => ({
      tag: String(r.tag),
      name: String(r.name ?? r.tag),
      url: typeof r.url === 'string' ? r.url : '',
      published_at: String(r.published_at ?? ''),
      prerelease: Boolean(r.prerelease),
      apk: num(r.apk),
      runtime: num(r.runtime),
      tool: num(r.tool),
      other: num(r.other),
      total: num(r.total),
    }));
}
