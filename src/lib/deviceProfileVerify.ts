// src/lib/deviceProfileVerify.ts — pure, dependency-free validation,
// server-side ZIP log verification, and Rust host_device.rs starter generation
// for private OneOS device profile & session submissions.
//
// Imported by the Worker routes (POST /api/device-profiles, POST /api/reports,
// admin UI) and directly by Bun unit tests without Worker bindings.

import { runtimeEngine } from './reportLabels';
export type RuntimeEngine = 'xnu' | 'gunyah' | 'ikernel';
import {
  REPORT_FIELD_MAX,
  extractZipEntries,
  parseAttestation,
  parseRedactions,
  type ReportAttestation,
  type ZipEntry,
} from './reportscan';

export const PROFILE_HEADER_MAX = 64 * 1024; // <= 64 KiB base64 X-OneiOS-Profile
export const PROFILE_SECTION_MAX_BYTES = 64 * 1024;
export const LOG_VERIFY_MEMBER_MAX = 8 * 1024 * 1024; // 8 MiB per verified log file
export const LOG_VERIFY_TOTAL_MAX = 24 * 1024 * 1024; // 24 MiB total verified text

export const PROFILE_KINDS = ['session_profile', 'device_test', 'bug_report'] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];

export const PROFILE_FORM_FACTORS = ['slab', 'fold-book', 'fold-flip'] as const;
export type ProfileFormFactor = (typeof PROFILE_FORM_FACTORS)[number];

export interface DeviceChecks {
  boot?: boolean | string | null;
  display?: boolean | string | null;
  touch?: boolean | string | null;
  return?: boolean | string | null;
  [k: string]: unknown;
}

export interface ProfileInfo {
  device?: string;
  takeover?: string;
  engine?: string;
  metal?: string | boolean;
  form_factor?: ProfileFormFactor | string;
  base?: string;
  base_by?: string;
  manufacturer?: string;
  brand?: string;
  model?: string;
  codename?: string;
  board?: string;
  android_hardware?: string;
  soc?: string;
  platform?: string;
  ram_mib?: number;
  udmabuf?: boolean | string;
  isa?: string;
  gpu_probe?: unknown;
  vulkan_version?: string;
  vulkan_level?: string | number;
  backlight?: unknown;
  wifi?: unknown;
  panels?: unknown[];
  touch?: unknown[];
  display_modes?: unknown[];
  safe_defaults?: unknown[];
  raw_host_info?: string;
  [k: string]: unknown;
}

export interface SessionInfo {
  staged?: boolean | string | Record<string, unknown>;
  runtime_label?: string;
  image_label?: string;
  image_kernel?: string;
  runtime_kernel?: string;
  android_kernel?: string;
  android_release?: string;
  android_api?: number | string;
  session_abi?: string;
  engine?: string;
  last_return?: unknown;
  active_switches?: string[];
  device_checks?: DeviceChecks;
  gpu_result?: unknown;
  [k: string]: unknown;
}

export interface ParsedProfileHeader {
  kind: ProfileKind;
  app_version: string;
  runtime_version: string;
  device_model: string;
  device_slug: string | null;
  attestation: ReportAttestation | null;
  redactions: Record<string, number>;
  profile_info: ProfileInfo;
  session_info: SessionInfo;
}

export interface LogVerificationResult {
  has_redaction_manifest: boolean;
  has_session_log: boolean;
  runtime_version: string | null;
  runtime_engine: RuntimeEngine | null;
  host_line: string | null;
  boot_verified: boolean;
  boot_markers: string[];
  returned_cleanly: boolean;
  device_mode_from_log: string | null;
  log_files: string[];
  warnings: string[];
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; hint: string };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function byteLen(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Parse and validate a private `profile_info` JSON object (or JSON string). */
export function parseProfileInfo(raw: unknown): Parsed<ProfileInfo> {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: {} };
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    if (byteLen(raw) > PROFILE_SECTION_MAX_BYTES) {
      return { ok: false, error: 'profile_info too large', hint: `profile_info is limited to ${PROFILE_SECTION_MAX_BYTES} bytes` };
    }
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'bad profile_info', hint: 'profile_info must be a JSON object' };
    }
  }
  if (!isPlainObject(obj)) {
    return { ok: false, error: 'bad profile_info', hint: 'profile_info must be a JSON object' };
  }
  const serialized = JSON.stringify(obj);
  if (byteLen(serialized) > PROFILE_SECTION_MAX_BYTES) {
    return { ok: false, error: 'profile_info too large', hint: `profile_info is limited to ${PROFILE_SECTION_MAX_BYTES} bytes` };
  }
  if (obj.form_factor !== undefined && obj.form_factor !== null && obj.form_factor !== '') {
    if (typeof obj.form_factor !== 'string' || !(PROFILE_FORM_FACTORS as readonly string[]).includes(obj.form_factor)) {
      return {
        ok: false,
        error: 'bad profile_info.form_factor',
        hint: `form_factor must be one of: ${PROFILE_FORM_FACTORS.join(' | ')}`,
      };
    }
  }
  for (const arrField of ['panels', 'touch', 'display_modes', 'safe_defaults'] as const) {
    if (obj[arrField] !== undefined && obj[arrField] !== null && !Array.isArray(obj[arrField])) {
      return { ok: false, error: `bad profile_info.${arrField}`, hint: `profile_info.${arrField} must be an array` };
    }
  }
  if (obj.ram_mib !== undefined && obj.ram_mib !== null && (typeof obj.ram_mib !== 'number' || !Number.isFinite(obj.ram_mib) || obj.ram_mib < 0)) {
    return { ok: false, error: 'bad profile_info.ram_mib', hint: 'profile_info.ram_mib must be a non-negative number' };
  }
  return { ok: true, value: obj as ProfileInfo };
}

/** Parse and validate a private `session_info` JSON object (or JSON string). */
export function parseSessionInfo(raw: unknown): Parsed<SessionInfo> {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: {} };
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    if (byteLen(raw) > PROFILE_SECTION_MAX_BYTES) {
      return { ok: false, error: 'session_info too large', hint: `session_info is limited to ${PROFILE_SECTION_MAX_BYTES} bytes` };
    }
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'bad session_info', hint: 'session_info must be a JSON object' };
    }
  }
  if (!isPlainObject(obj)) {
    return { ok: false, error: 'bad session_info', hint: 'session_info must be a JSON object' };
  }
  const serialized = JSON.stringify(obj);
  if (byteLen(serialized) > PROFILE_SECTION_MAX_BYTES) {
    return { ok: false, error: 'session_info too large', hint: `session_info is limited to ${PROFILE_SECTION_MAX_BYTES} bytes` };
  }
  if (obj.active_switches !== undefined && obj.active_switches !== null) {
    if (!Array.isArray(obj.active_switches) || obj.active_switches.some((x) => typeof x !== 'string')) {
      return { ok: false, error: 'bad session_info.active_switches', hint: 'session_info.active_switches must be an array of strings' };
    }
  }
  if (obj.device_checks !== undefined && obj.device_checks !== null && !isPlainObject(obj.device_checks)) {
    return { ok: false, error: 'bad session_info.device_checks', hint: 'session_info.device_checks must be an object' };
  }
  return { ok: true, value: obj as SessionInfo };
}

/** Decode and validate the base64 UTF-8 JSON `X-OneiOS-Profile` header. */
export function parseProfileHeader(headerValue: string): Parsed<ParsedProfileHeader> {
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return { ok: false, error: 'missing X-OneiOS-Profile header', hint: 'send base64-encoded UTF-8 JSON in X-OneiOS-Profile' };
  }
  if (trimmed.length > PROFILE_HEADER_MAX) {
    return { ok: false, error: 'X-OneiOS-Profile header too large', hint: `X-OneiOS-Profile is limited to ${PROFILE_HEADER_MAX} bytes base64` };
  }
  let parsed: unknown;
  try {
    const raw = Uint8Array.from(atob(trimmed), (c) => c.charCodeAt(0));
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return { ok: false, error: 'invalid X-OneiOS-Profile header', hint: 'X-OneiOS-Profile must be valid base64(UTF-8 JSON)' };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'invalid X-OneiOS-Profile header', hint: 'X-OneiOS-Profile must decode to a JSON object' };
  }

  const rawKind = parsed.kind === undefined || parsed.kind === null || parsed.kind === '' ? 'session_profile' : parsed.kind;
  if (typeof rawKind !== 'string' || !(PROFILE_KINDS as readonly string[]).includes(rawKind)) {
    return { ok: false, error: 'bad kind', hint: `kind must be one of: ${PROFILE_KINDS.join(' | ')}` };
  }

  const readStr = (key: string, max: number): Parsed<string> => {
    const v = parsed[key];
    if (v === undefined || v === null) return { ok: true, value: '' };
    if (typeof v !== 'string') return { ok: false, error: `bad ${key}`, hint: `${key} must be a string` };
    const s = v.trim();
    if (s.length > max) return { ok: false, error: `${key} too long`, hint: `${key} is limited to ${max} characters` };
    return { ok: true, value: s };
  };

  const appVersion = readStr('app_version', REPORT_FIELD_MAX);
  if (!appVersion.ok) return appVersion;
  const runtimeVersion = readStr('runtime_version', REPORT_FIELD_MAX);
  if (!runtimeVersion.ok) return runtimeVersion;
  const deviceModel = readStr('device_model', REPORT_FIELD_MAX);
  if (!deviceModel.ok) return deviceModel;
  const deviceSlug = readStr('device_slug', 64);
  if (!deviceSlug.ok) return deviceSlug;

  const attRaw =
    parsed.attestation === undefined || parsed.attestation === null
      ? ''
      : typeof parsed.attestation === 'string'
        ? parsed.attestation
        : JSON.stringify(parsed.attestation);
  const att = parseAttestation(attRaw);
  if (!att.ok) return att;

  const redRaw =
    parsed.redactions === undefined || parsed.redactions === null
      ? ''
      : typeof parsed.redactions === 'string'
        ? parsed.redactions
        : JSON.stringify(parsed.redactions);
  const red = parseRedactions(redRaw);
  if (!red.ok) return red;

  const prof = parseProfileInfo(parsed.profile_info);
  if (!prof.ok) return prof;
  const sess = parseSessionInfo(parsed.session_info);
  if (!sess.ok) return sess;

  return {
    ok: true,
    value: {
      kind: rawKind as ProfileKind,
      app_version: appVersion.value,
      runtime_version: runtimeVersion.value,
      device_model: deviceModel.value,
      device_slug: deviceSlug.value || null,
      attestation: att.value,
      redactions: red.value,
      profile_info: prof.value,
      session_info: sess.value,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Server-side ZIP log verification                                    */
/* ------------------------------------------------------------------ */

async function readZipEntryText(entry: ZipEntry, budget: { read: number }): Promise<string> {
  if (entry.method === 0) {
    const slice = entry.data.subarray(0, Math.min(entry.data.length, LOG_VERIFY_MEMBER_MAX));
    budget.read += slice.length;
    if (budget.read > LOG_VERIFY_TOTAL_MAX) {
      throw new Error('log verification exceeded memory budget');
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  }
  let offset = 0;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= entry.data.length) return controller.close();
      const end = Math.min(offset + 8 * 1024, entry.data.length);
      controller.enqueue(entry.data.slice(offset, end));
      offset = end;
    },
  }).pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const dec = new TextDecoder('utf-8', { fatal: false });
  let out = '';
  let fileBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.length, LOG_VERIFY_MEMBER_MAX - fileBytes);
      if (take > 0) {
        fileBytes += take;
        budget.read += take;
        if (budget.read > LOG_VERIFY_TOTAL_MAX) {
          throw new Error('log verification exceeded memory budget');
        }
        out += dec.decode(value.subarray(0, take), { stream: true });
      }
      if (fileBytes >= LOG_VERIFY_MEMBER_MAX) break;
    }
    out += dec.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
  }
  return out;
}

function entryBaseName(name: string): string {
  const norm = name.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = norm.lastIndexOf('/');
  return (idx >= 0 ? norm.slice(idx + 1) : norm).toLowerCase();
}

function isClientClaimedPass(v: unknown): boolean {
  if (v === true) return true;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s === 'true' || s === 'pass' || s === 'passed' || s === 'ok' || s === 'works' || s === 'yes';
  }
  return false;
}

function extractRuntimeVersion(sessionLog: string, summary: string): string | null {
  for (const text of [summary, sessionLog]) {
    if (!text) continue;
    const m1 = /^\s*runtime(?:[_ -]?version)?\s*[:=]\s*([^\r\n]+)/im.exec(text);
    if (m1?.[1]?.trim()) return m1[1].trim().slice(0, 120);
    const m2 = /\boneios-runtime[-_ ](v?\d+\.\d+[^\s,;)]*)/i.exec(text);
    if (m2?.[1]?.trim()) return m2[1].trim().slice(0, 120);
    const m3 = /\bxnuhost\s+(v?\d+\.\d+[^\s,;)]*)/i.exec(text);
    if (m3?.[1]?.trim()) return m3[1].trim().slice(0, 120);
  }
  return null;
}

function extractRuntimeEngine(sessionLog: string, summary: string): RuntimeEngine | null {
  for (const text of [sessionLog, summary]) {
    if (!text) continue;
    const explicit = /(?:runtime[_ -]?engine|\bengine)\s*[:=]\s*(ikernel|gunyah|xnu)\b/i.exec(text);
    if (explicit?.[1]) return runtimeEngine(explicit[1]);
    const flag = /--engine[=\s]+(ikernel|gunyah|xnu)\b/i.exec(text);
    if (flag?.[1]) return runtimeEngine(flag[1]);
  }
  if (/\bikernel:\s*/i.test(sessionLog)) return 'ikernel';
  if (/\bgunyah\b/i.test(sessionLog)) return 'gunyah';
  if (/\bxnuhost\b/i.test(sessionLog) && /\bDarwin Kernel Version\b/i.test(sessionLog)) return 'xnu';
  return null;
}

function extractHostLine(sessionLog: string, summary: string): string | null {
  for (const text of [sessionLog, summary]) {
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      if (/\bhost[-_ ]?device\s*=/i.test(t) || /^host\s*[:=]/i.test(t) || /\bdevice_mode\s*=/i.test(t) || /\bhost_profile\b/i.test(t)) {
        return t.slice(0, 240);
      }
    }
  }
  return null;
}

function extractDeviceMode(sessionLog: string, summary: string): string | null {
  for (const text of [sessionLog, summary]) {
    if (!text) continue;
    const m = /\b(?:host[-_ ]?device|device[-_ ]?mode)\s*[:=]\s*([A-Za-z0-9._-]+)/i.exec(text);
    if (m?.[1]) return m[1].trim().slice(0, 80);
  }
  return null;
}

function detectBootMarkers(sessionLog: string): string[] {
  if (!sessionLog) return [];
  const markers: string[] = [];
  if (/\bikernel:\s*started\b/i.test(sessionLog)) markers.push('ikernel: started');
  if (/\bikernel:\s*scanout:/i.test(sessionLog)) markers.push('ikernel: scanout');
  if (/Darwin Kernel Version/i.test(sessionLog)) markers.push('Darwin Kernel Version');
  if (
    /\bdisplay\s+flush(?:es|ed)?\s*[:=]\s*[1-9]\d*/i.test(sessionLog) ||
    /\bfb_flush(?:es)?\s*[:=]\s*[1-9]\d*/i.test(sessionLog) ||
    /\bscanout:[^\n]*flush(?:ed|es)?/i.test(sessionLog) ||
    /\bflush(?:ed|ing)?\s+(?:[1-9]\d*\s+)?(?:display|frame)/i.test(sessionLog)
  ) {
    markers.push('display flushes');
  }
  return markers;
}

function detectCleanReturn(returnOutcome: string, sessionLog: string, summary: string): boolean {
  const negative = /\b(?:fail(?:ed)?|crash(?:ed)?|panic(?:ked)?|timeout|timed[_ -]?out|abort(?:ed)?|error|unclean|hung|killed)\b/i;
  if (returnOutcome.trim()) {
    const t = returnOutcome.trim();
    if (negative.test(t)) return false;
    if (/\b(?:clean|ok|success|succeeded|returned|restored|android_restored)\b/i.test(t) || /\b(?:exit|status|code)\s*[:=]\s*0\b/i.test(t)) {
      return true;
    }
  }
  for (const text of [sessionLog, summary]) {
    if (!text) continue;
    if (/\breturn(?:ed)?\s+(?:to\s+android\s+)?cleanly\b/i.test(text)) return true;
    if (/\breturn[._ ]?outcome\s*[:=]\s*(?:ok|clean|success|restored)\b/i.test(text)) return true;
    if (/\b(?:takeover|android)\s+restored\s+(?:ok|cleanly)\b/i.test(text)) return true;
  }
  return false;
}

/**
 * Pure verifier over already-extracted text contents (used both by ZIP
 * verification and directly in unit tests).
 */
export function evaluateLogEvidence(input: {
  logFiles: string[];
  hasRedactionManifest: boolean;
  hasSessionLog: boolean;
  sessionLogText: string;
  returnOutcomeText: string;
  summaryText: string;
  profileInfo?: ProfileInfo;
  sessionInfo?: SessionInfo;
  clientRuntimeVersion?: string;
}): LogVerificationResult {
  const warnings: string[] = [];
  if (!input.hasRedactionManifest) warnings.push('missing redaction-manifest.txt');
  if (!input.hasSessionLog) warnings.push('missing xnuhost-session.log');

  const bootMarkers = input.hasSessionLog ? detectBootMarkers(input.sessionLogText) : [];
  const bootVerified = input.hasSessionLog && bootMarkers.length > 0;
  const returnedCleanly = detectCleanReturn(input.returnOutcomeText, input.sessionLogText, input.summaryText);
  const logRuntimeVersion = extractRuntimeVersion(input.sessionLogText, input.summaryText);
  const logRuntimeEngine = extractRuntimeEngine(input.sessionLogText, input.summaryText);
  const hostLine = extractHostLine(input.sessionLogText, input.summaryText);
  const deviceMode = extractDeviceMode(input.sessionLogText, input.summaryText);

  if (
    deviceMode?.toLowerCase() === 'none' ||
    (hostLine && /\bhost[-_ ]?device\s*=\s*none\b/i.test(hostLine)) ||
    /\bhost[-_ ]?device\s*=\s*none\b/i.test(input.sessionLogText)
  ) {
    warnings.push('log indicates host-device=none');
  }
  if (typeof input.profileInfo?.device === 'string' && input.profileInfo.device.trim().toLowerCase() === 'none') {
    warnings.push('profile_info.device is none');
  }

  const checks = input.sessionInfo?.device_checks;
  if (checks) {
    if (isClientClaimedPass(checks.boot) && !bootVerified) {
      warnings.push('client claimed device_checks.boot passed, but xnuhost-session.log does not prove iOS boot');
    }
    if (isClientClaimedPass(checks.display) && !bootVerified) {
      warnings.push('client claimed device_checks.display passed, but xnuhost-session.log does not prove boot/scanout');
    }
    if (isClientClaimedPass(checks.touch) && !bootVerified) {
      warnings.push('client claimed device_checks.touch passed, but xnuhost-session.log does not prove boot');
    }
    if (isClientClaimedPass(checks.return) && !returnedCleanly) {
      warnings.push('client claimed device_checks.return passed, but logs do not confirm clean return');
    }
  }

  const clientEngine = runtimeEngine(input.sessionInfo?.engine ?? input.profileInfo?.engine);
  if (clientEngine && logRuntimeEngine && clientEngine !== logRuntimeEngine) {
    warnings.push(`client engine (${clientEngine}) disagrees with log engine (${logRuntimeEngine})`);
  }

  const clientRv = (input.clientRuntimeVersion || '').trim();
  if (clientRv && logRuntimeVersion) {
    const a = clientRv.toLowerCase();
    const b = logRuntimeVersion.toLowerCase();
    if (!a.includes(b) && !b.includes(a)) {
      warnings.push(`client runtime_version (${clientRv}) disagrees with log (${logRuntimeVersion})`);
    }
  }

  return {
    has_redaction_manifest: input.hasRedactionManifest,
    has_session_log: input.hasSessionLog,
    runtime_version: logRuntimeVersion,
    runtime_engine: logRuntimeEngine,
    host_line: hostLine,
    boot_verified: bootVerified,
    boot_markers: bootMarkers,
    returned_cleanly: returnedCleanly,
    device_mode_from_log: deviceMode,
    log_files: input.logFiles,
    warnings,
  };
}

/**
 * Unpack a validated ZIP archive and compute server-verified facts from
 * `redaction-manifest.txt`, `xnuhost-session.log`, `return.outcome`, and `summary.txt`.
 */
export async function verifyBundleLogs(
  zipBytes: Uint8Array,
  context: {
    profileInfo?: ProfileInfo;
    sessionInfo?: SessionInfo;
    clientRuntimeVersion?: string;
  } = {},
): Promise<LogVerificationResult> {
  const entries = extractZipEntries(zipBytes);
  const logFiles = entries.map((e) => e.name);
  let hasRedactionManifest = false;
  let sessionEntry: ZipEntry | null = null;
  let returnEntry: ZipEntry | null = null;
  let summaryEntry: ZipEntry | null = null;

  for (const e of entries) {
    const base = entryBaseName(e.name);
    if (base === 'redaction-manifest.txt') hasRedactionManifest = true;
    else if (base === 'xnuhost-session.log' && !sessionEntry) sessionEntry = e;
    else if (base === 'return.outcome' && !returnEntry) returnEntry = e;
    else if (base === 'summary.txt' && !summaryEntry) summaryEntry = e;
  }

  const budget = { read: 0 };
  const sessionLogText = sessionEntry ? await readZipEntryText(sessionEntry, budget) : '';
  const returnOutcomeText = returnEntry ? await readZipEntryText(returnEntry, budget) : '';
  const summaryText = summaryEntry ? await readZipEntryText(summaryEntry, budget) : '';

  return evaluateLogEvidence({
    logFiles,
    hasRedactionManifest,
    hasSessionLog: Boolean(sessionEntry),
    sessionLogText,
    returnOutcomeText,
    summaryText,
    profileInfo: context.profileInfo,
    sessionInfo: context.sessionInfo,
    clientRuntimeVersion: context.clientRuntimeVersion,
  });
}

/* ------------------------------------------------------------------ */
/* Rust host_device.rs Device struct starter                           */
/* ------------------------------------------------------------------ */

function rustStr(v: unknown, fallback = ''): string {
  const s = typeof v === 'string' && v.trim() ? v.trim() : fallback;
  return JSON.stringify(s);
}

function rustIdent(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return 'NEW_DEVICE';
  return /^[0-9]/.test(cleaned) ? `DEV_${cleaned}` : cleaned;
}

function summarizeList(items: unknown[] | undefined): string[] {
  if (!Array.isArray(items) || !items.length) return [];
  return items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
}

/** Generate a copyable Rust `host_device.rs` `Device` struct starter from private profile info. */
export function generateRustDeviceStarter(
  profile: ProfileInfo,
  meta: { device_model?: string; device_slug?: string | null; boot_verified?: boolean } = {},
): string {
  const idSeed = String(profile.codename || profile.device || meta.device_slug || profile.model || meta.device_model || 'NEW_DEVICE');
  const constName = rustIdent(idSeed);
  const slugName = String(profile.device || profile.codename || meta.device_slug || 'todo-device').trim();
  const model = String(profile.model || meta.device_model || '').trim();
  const codename = String(profile.codename || '').trim();
  const board = String(profile.board || '').trim();
  const soc = String(profile.soc || profile.platform || '').trim();
  const formFactor = String(profile.form_factor || 'slab').trim();
  const base = String(profile.base || '').trim();
  const takeover = String(profile.takeover || 'auto').trim();
  const engine = String(profile.engine || 'ikernel').trim();
  const metal = profile.metal === undefined ? 'auto' : String(profile.metal);

  const panels = summarizeList(profile.panels);
  const touch = summarizeList(profile.touch);
  const displayModes = summarizeList(profile.display_modes);
  const safeDefaults = summarizeList(profile.safe_defaults);

  const lines: string[] = [
    `// Starter generated from OneOS profile submission (${meta.boot_verified ? 'boot-verified' : 'UNVERIFIED — verify on hardware'})`,
    `// Manufacturer: ${profile.manufacturer || profile.brand || 'unknown'} | SoC: ${soc || 'unknown'} | RAM: ${profile.ram_mib ?? '?'} MiB`,
    ...(base ? [`// Matched base: ${base}${profile.base_by ? ` (by ${profile.base_by})` : ''}`] : []),
    `pub const ${constName}: Device = Device {`,
    `    id: ${rustStr(slugName)},`,
    `    model: ${rustStr(model, 'TODO_MODEL')},`,
    `    codename: ${rustStr(codename, 'TODO_CODENAME')},`,
    `    board: ${rustStr(board)},`,
    `    soc: ${rustStr(soc, 'TODO_SOC')},`,
    `    form_factor: ${rustStr(formFactor)},`,
    `    base: ${base ? `Some(${rustStr(base)})` : 'None'},`,
    `    takeover: ${rustStr(takeover)},`,
    `    engine: ${rustStr(engine)},`,
    `    metal: ${rustStr(metal)},`,
    `    // Panels (${panels.length}): ${panels.length ? panels.join(' | ') : 'none reported'}`,
    `    panels: &[${panels.map((p) => rustStr(p)).join(', ')}],`,
    `    // Touch (${touch.length}): ${touch.length ? touch.join(' | ') : 'none reported'}`,
    `    touch: &[${touch.map((t) => rustStr(t)).join(', ')}],`,
    `    // Display modes (${displayModes.length}): ${displayModes.length ? displayModes.join(' | ') : 'none reported'}`,
    `    display_modes: &[${displayModes.map((m) => rustStr(m)).join(', ')}],`,
    `    safe_defaults: &[${safeDefaults.map((s) => rustStr(s)).join(', ')}],`,
    `    // Backlight: ${profile.backlight ? JSON.stringify(profile.backlight) : 'unreported'}`,
    `    // Wi-Fi: ${profile.wifi ? JSON.stringify(profile.wifi) : 'unreported'}`,
    `    // Vulkan: ${profile.vulkan_version || 'unknown'} (level ${profile.vulkan_level ?? '?'}) | udmabuf: ${profile.udmabuf ?? '?'} | ISA: ${profile.isa || '?'}`,
    `};`,
  ];
  return lines.join('\n');
}
