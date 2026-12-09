// src/lib/reportscan.ts — pure helpers for app reports (POST /api/reports).
// Dependency-free on purpose: tests/api/reports.test.ts imports this outside
// the Worker. The route (src/routes/api/reports.ts) maps the returned error
// strings onto {error, hint} answers and holds the DB, R2 and GitHub parts.

export const REPORT_BUNDLE_MAX = 32 * 1024 * 1024; // 32 MiB, the gzip bundle
/** Multipart overhead on top of the bundle cap, like REQUEST_MAX for media. */
export const REPORT_REQUEST_MAX = REPORT_BUNDLE_MAX + 64 * 1024;
/** The decompressed text is scanned until this many characters; past it the
 * scan stops (the app redacts before upload; this is defense in depth). */
export const REPORT_SCAN_CHARS_MAX = 32 * 1024 * 1024;
/** Characters of decoded text kept between chunks, so a match never sits on
 * a chunk boundary unnoticed (the longest pattern is a line). */
export const SCAN_CARRY_CHARS = 512;

export const REPORT_TEXT_MAX = 2000; // works / broken / changed
export const REPORT_FIELD_MAX = 120; // app_version, runtime_version, device_model
export const SETTINGS_MAX_LINES = 64;
export const SETTINGS_LINE_MAX = 120;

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
export function scanChunk(chunk: string, carry: string): { hits: ScanCategory[]; carry: string } {
  const text = carry + chunk;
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
