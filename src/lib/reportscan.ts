// src/lib/reportscan.ts — pure helpers for app reports (POST /api/reports).
// Dependency-free on purpose: tests/api/reports.test.ts imports this outside
// the Worker. The route (src/routes/api/reports.ts) maps the returned error
// strings onto {error, hint} answers and holds the DB, R2 and GitHub parts.

import { runtimeEngine } from './reportLabels';

export const REPORT_BUNDLE_MAX = 100_000_000; // Decimal 100 MB on the wire.
/** Keep the whole HTTP body inside the edge limit. Raw ZIP has no multipart overhead. */
export const REPORT_REQUEST_MAX = REPORT_BUNDLE_MAX;
export const REPORT_RAW_METADATA_MAX = 112 * 1024;
/** Full privacy scan, with room for redaction expansion. Never accept a partial scan. */
export const REPORT_SCAN_BYTES_MAX = 256 * 1024 * 1024;
export class ReportScanLimitError extends Error {}
/** Characters of decoded text kept between chunks, so a match never sits on
 * a chunk boundary unnoticed (the longest pattern is a line). */
export const SCAN_CARRY_CHARS = 512;

export const REPORT_TEXT_MAX = 2000; // works / broken / changed
export const REPORT_FIELD_MAX = 120; // app_version, runtime_version, device_model
export const SETTINGS_MAX_LINES = 64;
export const SETTINGS_LINE_MAX = 120;
export const ZIP_MAX_ENTRIES = 256;

export type BundleFormat = 'zip' | 'gzip';

/** Detect the archive format from magic bytes: ZIP (50 4b 03 04) or gzip (1f 8b). */
export function detectBundleFormat(bytes: Uint8Array): BundleFormat | null {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return 'zip';
  }
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return 'gzip';
  }
  return null;
}

export interface ZipEntry {
  name: string;
  method: number;
  data: Uint8Array;
  uncompressedSize: number;
}

/**
 * Parse a ZIP archive via its Central Directory (dependency-free, works in
 * Workers and Bun). Supports stored (0) and deflate (8) members, matching
 * `oneios-tool log bundle`. Throws on truncated, malformed or oversized archives.
 */
export function extractZipEntries(zip: Uint8Array): ZipEntry[] {
  if (zip.length < 22) throw new Error('zip archive is too short');
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Locate End of Central Directory (0x06054b50), scanning backward up to 64 KiB comment.
  const minEocd = Math.max(0, zip.length - 65557);
  let eocd = -1;
  for (let i = zip.length - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('missing zip end-of-central-directory');
  const totalEntries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (totalEntries > ZIP_MAX_ENTRIES) {
    throw new Error(`zip has too many entries (${totalEntries} > ${ZIP_MAX_ENTRIES})`);
  }
  if (cdOffset + cdSize > eocd) {
    throw new Error('zip central directory exceeds archive bounds');
  }
  const dec = new TextDecoder('utf-8', { fatal: false });
  const entries: ZipEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdOffset + cdSize) throw new Error('truncated zip central directory entry');
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('bad zip central directory signature');
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const entryEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (entryEnd > cdOffset + cdSize) throw new Error('zip entry metadata out of bounds');
    const name = dec.decode(zip.subarray(pos + 46, pos + 46 + nameLen));
    pos = entryEnd;

    if (name.endsWith('/') || (compressedSize === 0 && uncompressedSize === 0)) continue;
    if (method !== 0 && method !== 8) {
      throw new Error(`unsupported zip compression method ${method}`);
    }
    if (localOffset + 30 > zip.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error('bad zip local file header');
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > zip.length) {
      throw new Error('zip member data out of bounds');
    }
    entries.push({
      name,
      method,
      data: zip.subarray(dataStart, dataStart + compressedSize),
      uncompressedSize,
    });
  }
  return entries;
}

/** Match a reported device_model (e.g. "SM-S928B (e3q)") against tracked devices' model strings. */
export function matchDeviceSlug(
  deviceModel: string,
  devices: ReadonlyArray<{ slug: string; model: string | null }>,
): string | null {
  const haystack = deviceModel.trim().toUpperCase().replace(/_/g, '-');
  if (!haystack) return null;
  let best: { slug: string; len: number } | null = null;
  for (const d of devices) {
    if (!d.model) continue;
    for (const raw of d.model.split(/[/,\s]+/)) {
      const token = raw.trim().toUpperCase().replace(/_/g, '-');
      if (token.length < 4) continue;
      if (haystack.includes(token) && (!best || token.length > best.len)) {
        best = { slug: d.slug, len: token.length };
      }
    }
  }
  return best?.slug ?? null;
}

/* ------------------------------------------------------------------ */
/* Field parsing (multipart text fields are strings)                   */
/* ------------------------------------------------------------------ */

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; hint: string };

/** settings: a JSON array of strings, at most 64 lines of 120 characters. */
export function parseSettings(raw: string): Parsed<string[]> {
  if (!raw.trim()) return { ok: true, value: [] };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'bad settings', hint: 'settings must be a JSON array of strings' };
  }
  if (!Array.isArray(v)) return { ok: false, error: 'bad settings', hint: 'settings must be a JSON array of strings' };
  if (v.length > SETTINGS_MAX_LINES) {
    return { ok: false, error: 'too many settings lines', hint: `settings are limited to ${SETTINGS_MAX_LINES} lines` };
  }
  const lines: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') return { ok: false, error: 'bad settings line', hint: 'every settings line must be a string' };
    if (item.length > SETTINGS_LINE_MAX) {
      return { ok: false, error: 'settings line too long', hint: `settings lines are limited to ${SETTINGS_LINE_MAX} characters` };
    }
    lines.push(item);
  }
  return { ok: true, value: lines };
}

export const REDACTIONS_MAX_KEYS = 32;
export const REDACTIONS_KEY_MAX = 40;
export const METRICS_MAX_BYTES = 64 * 1024;
export const METRICS_MAX_SAMPLES = 300;

export interface ReportAttestation {
  nonce: string;
  sig: string;
  expires_at: string;
  difficulty: number;
  device_fp: string;
  counter: number;
  bundle_sha256?: string;
  metrics_sha256?: string;
}

/** Count leading zero bits in a SHA-256 digest (for Hashcash PoW verification). */
export function leadingZeroBits(digest: Uint8Array): number {
  let bits = 0;
  for (const b of digest) {
    if (b === 0) {
      bits += 8;
    } else {
      bits += Math.clz32(b) - 24;
      break;
    }
  }
  return bits;
}

/** Validate and cap structured telemetry JSON extracted by `oneios-tool`. */
export function parseMetrics(raw: string): Parsed<Record<string, unknown>> {
  if (!raw.trim()) return { ok: true, value: {} };
  if (new TextEncoder().encode(raw).byteLength > METRICS_MAX_BYTES) {
    return { ok: false, error: 'metrics too large', hint: `metrics are limited to ${METRICS_MAX_BYTES} bytes` };
  }
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'bad metrics', hint: 'metrics must be a JSON object' };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, error: 'bad metrics', hint: 'metrics must be a JSON object' };
  }
  const src = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ['duration_s', 'fps', 'temp', 'battery', 'faults', 'worked', 'failed', 'config']) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  if (src.runtime_engine !== undefined) {
    const engine = runtimeEngine(src.runtime_engine);
    if (!engine) return { ok: false, error: 'bad runtime engine', hint: 'runtime_engine must be xnu, gunyah or ikernel' };
    out.runtime_engine = engine;
  }
  for (const key of ['fps', 'temp', 'battery']) {
    const group = out[key];
    if (!group || typeof group !== 'object' || !('samples' in group)) continue;
    const samples = group.samples;
    if (!Array.isArray(samples) || samples.length > METRICS_MAX_SAMPLES) {
      return { ok: false, error: 'bad metrics samples', hint: `${key}.samples must be an array of up to ${METRICS_MAX_SAMPLES} points` };
    }
    const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
    if (samples.some((p) => !p || !number(p.t) || p.t < 0 ||
      (key === 'fps' && !number(p.v)) ||
      (key === 'temp' && [p.soc, p.case, p.bat].some((v) => v != null && !number(v))) ||
      (key === 'battery' && p.ma != null && !number(p.ma)))) {
      return { ok: false, error: 'bad metrics samples', hint: `${key}.samples must contain numeric readings and nonnegative timestamps` };
    }
  }
  return { ok: true, value: out };
}

/** Parse cryptographic anti-spam attestation JSON produced by `oneios-tool`. */
export function parseAttestation(raw: string): Parsed<ReportAttestation | null> {
  if (!raw.trim()) return { ok: true, value: null };
  if (raw.length > 4096) return { ok: false, error: 'bad attestation', hint: 'attestation object is too large' };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'bad attestation', hint: 'attestation must be a JSON object' };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, error: 'bad attestation', hint: 'attestation must be a JSON object' };
  }
  const o = v as Record<string, unknown>;
  if (typeof o.nonce !== 'string' || !/^[A-Za-z0-9_-]{12,64}$/.test(o.nonce)) {
    return { ok: false, error: 'bad attestation', hint: 'attestation.nonce is invalid' };
  }
  if (typeof o.sig !== 'string' || !/^[0-9a-f]{64}$/.test(o.sig)) {
    return { ok: false, error: 'bad attestation', hint: 'attestation.sig must be 64-hex HMAC-SHA256' };
  }
  if (typeof o.expires_at !== 'string' || !Number.isFinite(Date.parse(o.expires_at))) {
    return { ok: false, error: 'bad attestation', hint: 'attestation.expires_at must be an ISO timestamp' };
  }
  if (typeof o.difficulty !== 'number' || !Number.isInteger(o.difficulty) || o.difficulty < 8 || o.difficulty > 24) {
    return { ok: false, error: 'bad attestation', hint: 'attestation.difficulty must be an integer 8..24' };
  }
  if (typeof o.device_fp !== 'string' || !/^[0-9a-f]{16,64}$/.test(o.device_fp)) {
    return { ok: false, error: 'bad attestation', hint: 'attestation.device_fp must be hex' };
  }
  if (typeof o.counter !== 'number' || !Number.isInteger(o.counter) || o.counter < 0) {
    return { ok: false, error: 'bad attestation', hint: 'attestation.counter must be a non-negative integer' };
  }
  let bundle_sha256: string | undefined;
  if (o.bundle_sha256 !== undefined && o.bundle_sha256 !== null && o.bundle_sha256 !== '') {
    if (typeof o.bundle_sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(o.bundle_sha256)) {
      return { ok: false, error: 'bad attestation', hint: 'attestation.bundle_sha256 must be 64-hex SHA-256' };
    }
    bundle_sha256 = o.bundle_sha256.toLowerCase();
  }
  let metrics_sha256: string | undefined;
  if (o.metrics_sha256 !== undefined && o.metrics_sha256 !== null && o.metrics_sha256 !== '') {
    if (typeof o.metrics_sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(o.metrics_sha256)) {
      return { ok: false, error: 'bad attestation', hint: 'attestation.metrics_sha256 must be 64-hex SHA-256' };
    }
    metrics_sha256 = o.metrics_sha256.toLowerCase();
  }
  return {
    ok: true,
    value: {
      nonce: o.nonce,
      sig: o.sig,
      expires_at: o.expires_at,
      difficulty: o.difficulty,
      device_fp: o.device_fp,
      counter: o.counter,
      ...(bundle_sha256 !== undefined ? { bundle_sha256 } : {}),
      ...(metrics_sha256 !== undefined ? { metrics_sha256 } : {}),
    },
  };
}

/** redactions: a JSON object of per-type counts (non-negative integers). */
export function parseRedactions(raw: string): Parsed<Record<string, number>> {
  if (!raw.trim()) return { ok: true, value: {} };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'bad redactions', hint: 'redactions must be a JSON object of counts, e.g. {"serial": 12}' };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, error: 'bad redactions', hint: 'redactions must be a JSON object of counts, e.g. {"serial": 12}' };
  }
  const out: Record<string, number> = {};
  const keys = Object.keys(v);
  if (keys.length > REDACTIONS_MAX_KEYS) {
    return { ok: false, error: 'too many redaction types', hint: `redactions are limited to ${REDACTIONS_MAX_KEYS} types` };
  }
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!k || k.length > REDACTIONS_KEY_MAX) {
      return { ok: false, error: 'bad redaction type', hint: `redaction type names are limited to ${REDACTIONS_KEY_MAX} characters` };
    }
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      return { ok: false, error: 'bad redaction count', hint: `redactions["${k}"] must be a non-negative integer` };
    }
    out[k] = n;
  }
  return { ok: true, value: out };
}

/* ------------------------------------------------------------------ */
/* Identifier scan (defense in depth behind the app's redaction)       */
/* ------------------------------------------------------------------ */

/**
 * Luhn check. True for 15-digit IMEIs and 16-digit payment-card numbers
 * with a valid check digit; a random long digit run almost never passes.
 */
export function luhnValid(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    let v = d;
    if (dbl) {
      v *= 2;
      if (v > 9) v -= 9;
    }
    sum += v;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export const SCAN_CATEGORIES = ['luhn-digit-run', 'serial-key-value', 'hex40-word'] as const;
export type ScanCategory = (typeof SCAN_CATEGORIES)[number];

const DIGIT_RUN = /(?<!\d)\d{15,16}(?!\d)/g;
const HEX40 = /(?<![0-9a-fA-F])[0-9a-f]{40}(?![0-9a-fA-F])/g;
// A line naming a serial-style key ("SerialNumber:", "IMEI =", "sn:") with a
// long alphanumeric value; the value is never echoed, only the category.
const SERIAL_LINE = /^[^\S\n]*[\w .-]{0,40}(?:serial(?:[ _-]?number)?|serialnumber|imei|meid|udid|sn)[\w .-]{0,20}[:=][^\S\n]*([A-Za-z0-9]{12,})[^\S\n]*$/gim;

/** One streaming step: scan `chunk` (plus the `carry` from before it). */
export function scanChunk(chunk: string, carry: string, inspect?: (text: string) => void): { hits: ScanCategory[]; carry: string } {
  const text = carry + chunk;
  inspect?.(text);
  const hits = new Set<ScanCategory>();
  for (const m of text.matchAll(DIGIT_RUN)) if (luhnValid(m[0])) hits.add('luhn-digit-run');
  for (const _m of text.matchAll(HEX40)) hits.add('hex40-word');
  for (const _m of text.matchAll(SERIAL_LINE)) hits.add('serial-key-value');
  return { hits: [...hits], carry: text.length > SCAN_CARRY_CHARS ? text.slice(-SCAN_CARRY_CHARS) : text };
}

/** Scan a whole decoded text (the one-shot form of scanChunk). */
export function scanBundleText(text: string): ScanCategory[] {
  const hits = new Set<ScanCategory>();
  let carry = '';
  const step = 1 << 20;
  for (let i = 0; i < text.length; i += step) {
    const r = scanChunk(text.slice(i, i + step), carry);
    for (const h of r.hits) hits.add(h);
    carry = r.carry;
  }
  return [...hits];
}

/** Stream-decompress and scan a single raw stream (gzip or deflate-raw). */
async function scanStream(
  bytes: Uint8Array,
  encoding: 'gzip' | 'deflate-raw',
  scan: (chunk: string, carry: string) => string,
  budget: { scanned: number },
): Promise<void> {
  let offset = 0;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      const end = Math.min(offset + 8 * 1024, bytes.length);
      // One bounded copy per chunk, not a Blob copy of the whole archive.
      controller.enqueue(bytes.slice(offset, end));
      offset = end;
    },
  }).pipeThrough(new DecompressionStream(encoding));
  const dec = new TextDecoder('utf-8', { fatal: false });
  let carry = '';
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      budget.scanned += value.length;
      if (budget.scanned > REPORT_SCAN_BYTES_MAX) throw new ReportScanLimitError();
      for (let i = 0; i < value.length; i += 64 * 1024) {
        carry = scan(dec.decode(value.subarray(i, i + 64 * 1024), { stream: true }), carry);
      }
    }
    const tail = dec.decode();
    if (tail) scan(tail, carry);
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
  }
}

/**
 * Decompress a ZIP or gzip bundle and scan its text members (capped at
 * REPORT_SCAN_BYTES_MAX bytes) for surviving identifiers. Throws on corrupt
 * archives or if the complete scan cannot fit that budget. An optional
 * inspector sees the same overlapping text chunks, never across members.
 */
export async function scanBundleArchive(bytes: Uint8Array, format: BundleFormat, inspect?: (text: string) => void): Promise<ScanCategory[]> {
  const hits = new Set<ScanCategory>();
  const scan = (chunk: string, carry: string) => {
    const result = scanChunk(chunk, carry, inspect);
    for (const h of result.hits) hits.add(h);
    return result.carry;
  };
  const budget = { scanned: 0 };
  if (format === 'gzip') {
    await scanStream(bytes, 'gzip', scan, budget);
    return [...hits];
  }
  const entries = extractZipEntries(bytes);
  const dec = new TextDecoder('utf-8', { fatal: false });
  for (const entry of entries) {
    if (entry.method === 0) {
      budget.scanned += entry.data.length;
      if (budget.scanned > REPORT_SCAN_BYTES_MAX) throw new ReportScanLimitError();
      let carry = '';
      for (let i = 0; i < entry.data.length; i += 64 * 1024) {
        carry = scan(dec.decode(entry.data.subarray(i, i + 64 * 1024), { stream: true }), carry);
      }
      scan(dec.decode(), carry);
    } else {
      await scanStream(entry.data, 'deflate-raw', scan, budget);
    }
  }
  return [...hits];
}

/* ------------------------------------------------------------------ */
/* Issue-state sync                                                    */
/* ------------------------------------------------------------------ */

export type IssueState = 'open' | 'closed' | 'completed' | 'unknown';

/**
 * GitHub issue state -> the tracker's reported -> fixed signal: closed with
 * state_reason "completed" means fixed; any other closed means closed;
 * anything unmapped stays unknown.
 */
export function mapIssueState(state: unknown, stateReason: unknown): IssueState {
  if (state === 'open') return 'open';
  if (state === 'closed') return stateReason === 'completed' ? 'completed' : 'closed';
  return 'unknown';
}

/** The first line(s) of a report text, capped, for lists and issue titles. */
export function excerpt(text: string, max = 160): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}
