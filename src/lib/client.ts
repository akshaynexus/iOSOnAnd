/**
 * src/lib/client.ts: typed fetch wrappers for the /api/* endpoints the UI
 * uses, plus the two SSR loaders (server functions) the pages read from.
 *
 * Writes follow the permission contract:
 *   claim a device          any logged-in user      POST /api/claims
 *   edit an area status     admin or maintainer     PUT  /api/status/:device/:area
 *   add / edit a fork       admin or maintainer     POST /api/forks, PATCH /api/forks/:id
 *   add an update post      admin or any maintainer POST /api/posts
 *   approve / reject claims admin                   POST /api/claims/:id/approve|reject
 *
 * Auth: login/signup set a cookie session (credentials: same-origin). Every
 * wrapper also takes { token }, sent as `Authorization: Bearer <token>`.
 * Errors are { error, hint } JSON and surface as ApiRequestError.
 */

import { createServerFn } from "@tanstack/react-start";
import type { GroupOptions, PhoneRuntimeGroup } from "@/lib/reportGroups";
import type { ThermalPeaks } from "@/lib/thermalPeaks";

export type AreaState = "works" | "in-progress" | "broken" | "unknown";
export type Verified = "fork-claim" | "reproduced" | "merged";
export type ClaimStatus = "pending" | "approved" | "rejected";

export const STATES: AreaState[] = ["works", "in-progress", "broken", "unknown"];
export const VERIFIED: Verified[] = ["fork-claim", "reproduced", "merged"];

export interface Area {
  slug: string;
  name: string;
  notes: string;
  /** 'oneios': only applies to OneiOS-based ports (v2). Missing = 'all'. */
  scope?: "all" | "oneios" | "extra" | string;
}

/** A user as the API embeds it in forks, media and claims. */
export interface UserRef {
  id: number;
  display_name: string;
  github_login: string | null;
}

export type RepoKind = "upstream" | "fork" | "standalone";
export type SupportLevel = "primary" | "merged" | "ported" | "claimed";

/** A phone a repo supports (fork.supports). */
export interface RepoSupport {
  device_slug: string;
  device_name?: string;
  is_main?: boolean;
  support: SupportLevel | string;
  via: string | null;
  note: string;
}

export const FORK_MODES = ["native", "emulator", "emu-nativeboot"] as const;
export type ForkMode = (typeof FORK_MODES)[number];

/** A repo that supports a device (device.supported_by), main repo first. */
export interface SupportedBy {
  /** The dashboard also carries the iOS states of secondary repos for project summaries. */
  states?: Record<string, AreaState>;
  status?: AreaState;
  best_result?: string;
  maintainer_count?: number;
  works?: number;
  broken?: number;
  in_progress?: number;
  boots?: number;
  fork_id?: number;
  repo: string;
  kind: RepoKind | string;
  mode?: ForkMode | string;
  /** The repo family (lineage), when the API sends it. */
  base_project?: string;
  support: SupportLevel | string;
  via: string | null;
  note: string;
  is_main?: boolean;
}

export type LineageRelation = "fork-of" | "derived-from" | "ported-from" | "uses";

export interface BasedOn {
  base: string;
  base_repo_url: string | null;
  relation: LineageRelation | string;
  category?: string;
  note: string;
}

export const RELATION_LABELS: Record<string, string> = {
  "fork-of": "Fork of",
  "derived-from": "Derived from",
  "ported-from": "Ported from",
  uses: "Uses",
};

export interface Lineage {
  nodes: { repo: string; base_project: string; device_slug: string | null }[];
  edges: { from: string; to: string; relation: string }[];
}

export function getLineage(opts?: CallOptions): Promise<Lineage> {
  return req("/api/lineage", undefined, opts);
}

export interface Media {
  id: number;
  device_slug: string;
  fork_id: number | null;
  area_slug: string | null;
  /** The status change it is evidence for (status_history id). */
  history_id?: number | null;
  /** The notable feature it shows. */
  feature_id?: number | null;
  url: string;
  content_type: string;
  kind: "image" | "video";
  bytes: number;
  width: number | null;
  height: number | null;
  caption: string;
  user: UserRef | null;
  created: string;
}

/** A known GPU issue on a phone (GET /api/devices/:slug/gpu/issues, /api/gpu/issues). */
export interface GpuIssue {
  id: number;
  device_slug: string;
  kind: "white-widgets" | "black-ui" | "gpu-fault" | "out-of-memory" | "artifacts" | "slow" | "crash" | "other";
  kind_label: string;
  state: "open" | "workaround" | "fixed";
  title: string;
  cause: string;
  fix: string;
  detail: string;
  source: string;
  os_version: string;
  who: string;
  created: string;
  updated: string;
}

/** A port repo's porting record from a porting framework (UniXNU), summary form. */
export interface PortingRecordSummary {
  key: string;
  framework: string;
  record: string;
  codename: string;
  repo: string;
  device_slug: string | null;
  title: string;
  soc: string;
  os_profile: string;
  summary: string;
  counts: { device_verified: number; host_verified: number; implemented: number; planned: number };
  area_status: Record<string, string>;
  page_url: string;
  source_url: string;
  imported: string;
}

export interface PortingArea {
  id: string;
  status: string;
  components: string[];
  completion: string[];
  limits: string[];
  next_action: string[];
  procedure: string[];
  evidence: Array<{ kind: string; reference: string; result: string }>;
}

export interface PortingRecord extends PortingRecordSummary {
  areas: PortingArea[];
  components: string[];
}

/** POST /api/porting/:key/apply: write the record's areas to its phone (the phone's maintainers or an admin). */
export function applyPortingRecord(
  key: string,
  input: { overwrite?: boolean; areas?: string[] } = {},
  opts?: CallOptions,
): Promise<{ device: string; applied: Array<{ area: string; state: string }>; kept: string[]; ios_version: string }> {
  return req(`/api/porting/${encodeURIComponent(key)}/apply`, { method: "POST", body: JSON.stringify(input) }, opts);
}

export function getPortingRecord(key: string, opts?: CallOptions): Promise<{ record: PortingRecord }> {
  return req(`/api/porting/${encodeURIComponent(key)}`, undefined, opts);
}

/** How a phone's GPU acceleration works and how fast (GET /api/devices/:slug/gpu). */
export interface GpuAccel {
  device_slug: string;
  method: "native-metal" | "metal-vulkan" | "metal-gl" | "gles" | "virtio-gpu" | "cpu" | "other" | "unknown";
  method_label: string;
  stack: string;
  fps_low: number | null;
  fps_high: number | null;
  fps_note: string;
  repos: string[];
  detail: string;
  source: string;
  os_version: string;
  who: string;
  updated: string;
}

export type AppleAuthMethod =
  | "on-device"
  | "one-off-script"
  | "mac-required"
  | "server-helper"
  | "signed-out-only"
  | "none"
  | "other"
  | "unknown";

/** How Apple services and Apple ID auth/verification work (GET /api/devices/:slug/apple-services). */
export interface AppleServices {
  device_slug: string;
  auth_method: AppleAuthMethod;
  auth_method_label: string;
  signed_out: string[];
  signed_in: string[];
  limitations: string;
  detail: string;
  source: string;
  os_version: string;
  who: string;
  updated: string;
}

/** The system a status is about: ios covers iOS and iPadOS. */
export type Os = "ios" | "macos" | "tvos";
export const OS_LABELS: Record<Os, string> = { ios: "iOS", macos: "macOS", tvos: "tvOS" };

export interface DeviceStatusEntry {
  device_slug: string;
  area_slug: string;
  /** Missing on rows from before migration 0012: ios. */
  os?: Os | string;
  os_version?: string;
  state: AreaState;
  detail: string;
  source: string;
  updated: string;
  area_name?: string;
}

export interface Fork {
  id: number;
  device_slug: string | null;
  repo: string;
  branch: string;
  url: string;
  best_result: string;
  ported: string;
  fork_only: string;
  verified: Verified;
  /** v2: the user who maintains the repo; older responses send nothing (or a label). */
  maintainer?: UserRef | string | null;
  /** Everyone who maintains the repo (a repo can have several), longest-standing first. */
  maintainers?: Array<UserRef & { since: string }>;
  maintainer_since?: string | null;
  maintainer_user_id?: number | null;
  /** v2: 'upstream' (a project's main repo), 'fork' or 'standalone'. Missing = 'fork'. */
  kind?: RepoKind | string;
  /** Execution mode: 'native', 'emulator', or 'emu-nativeboot' (soft emulator with rooted takeover). */
  mode?: ForkMode | string;
  /** v2: every phone this repo supports, with how. */
  supports?: RepoSupport[];
  /** v2 lineage: the family label ('OneiOS', 'ios-sweet', 'HackiOS', 'custom', ...). */
  base_project?: string;
  /** v2 lineage: what the repo is built on. */
  based_on?: BasedOn[];
  notes: string;
  updated: string;
}

/** "@login" or the display name of a fork's maintainer, or null. */
export function forkMaintainer(f: Pick<Fork, "maintainer" | "maintainers">): string | null {
  const label = (u: UserRef) => (u.github_login ? `@${u.github_login}` : u.display_name || `user#${u.id}`);
  if (f.maintainers?.length) {
    const names = f.maintainers.map(label);
    return names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  }
  const m = f.maintainer;
  if (!m) return null;
  if (typeof m === "string") return m;
  return label(m);
}

export function forkKind(f: Pick<Fork, "kind">): RepoKind {
  return f.kind === "upstream" || f.kind === "standalone" ? f.kind : "fork";
}

export interface Claim {
  id: number;
  device_slug: string;
  /** Present when the API sends it; older responses only carry the label. */
  user_id?: number;
  user: string;
  note: string;
  status: ClaimStatus;
  updated: string;
}

export interface Post {
  id: number;
  title: string;
  url: string;
  published: string;
  note: string;
  /** The post's own preview image (migration 0007); '' when none. */
  image_url?: string;
  image_width?: number | null;
  image_height?: number | null;
}

/** A device row as /api/devices lists it. */
export interface DeviceRow {
  slug: string;
  name: string;
  model: string;
  soc: string;
  /** The GPU: the device's own, else from the chip; '' when unknown. */
  gpu?: string;
  gpu_source?: "device" | "chip" | "";
  /** E.g. "Adreno 6xx", "Mali Valhall (JM)". */
  gpu_family?: string;
  /** The open driver whose code is the hardware reference, e.g. "freedreno / Turnip (msm)". */
  gpu_driver?: string;
  /** How the GPU acceleration works and how fast; null when nobody recorded it. */
  gpu_accel?: GpuAccel | null;
  /** Known GPU issues, open first. */
  gpu_issues?: GpuIssue[];
  /** How Apple services and Apple ID auth/verification work; null when nobody recorded it. */
  apple_services?: AppleServices | null;
  /** Porting records of its repos (UniXNU's device records), best-verified first. */
  porting?: PortingRecordSummary[];
  /** Page views (GET /api/devices/:slug only). */
  views?: Views;
  repo_kind: string;
  status: AreaState;
  best_result: string;
  notes: string;
  updated: string;
  /** v2 fields; absent until migration 0004 is applied. */
  base?: "oneios" | "other" | string;
  ios_version?: string;
  /** The macOS version a port runs, when one does. */
  macos_version?: string;
  tvos_version?: string;
  /** Status rows for other systems than iOS, by system (macos, tvos). */
  os_statuses?: Record<string, DeviceStatusEntry[]>;
  /** Other notable features: what the checklist does not list, or uncommon hardware that works. */
  features?: DeviceFeature[];
  /** The maintainers with their user ids (links to /u/<id>). */
  maintainer_users?: Array<{ id: number; label: string; github_login: string | null }>;
  image_url?: string;
  image_credit?: string;
  image_license?: string;
  image_source_url?: string;
  latest_media?: Media | null;
  media_count?: number;
  supported_by?: SupportedBy[];
  /** v2: the families (base_project) of the repos that support the device, first = main. */
  families?: string[];
  /** v2: families[0], '' with no repo, 'unknown' when no repo has lineage. */
  family?: string;
}

/** A device with its nested rows, as /api/devices/:slug returns it. */
export interface Device extends DeviceRow {
  result_fork_id?: number | null;
  result_repo?: string | null;
  main_fork_id?: number | null;
  main_repo?: string | null;
  area_names: Record<string, string>;
  statuses: DeviceStatusEntry[];
  forks: Fork[];
  claims: Claim[];
  /** Labels of approved maintainers, when the API sends them. */
  maintainers?: string[];
}

/** Approved maintainers: the API's list, else the approved claims. */
export function maintainersOf(device: Pick<Device, "claims" | "maintainers">): string[] {
  if (Array.isArray(device.maintainers)) return device.maintainers;
  return device.claims.filter((c) => c.status === "approved").map((c) => c.user);
}

export interface ChangelogEntry {
  id: number;
  who: string;
  summary: string;
  created: string;
}

export interface User {
  id: number;
  email: string | null;
  display_name: string;
  github_login: string | null;
  is_admin: boolean;
  created: string;
}

export interface Me {
  user: User;
  /** Device slugs this user maintains (approved claims). Missing = none. */
  maintains: string[];
  /** May add update posts (admin or any maintainer), when the API says so. */
  can_post?: boolean;
  /** v2: repos (OWNER/REPO) this user maintains. */
  maintains_repos: string[];
}

export const TOKEN_SCOPES = ["all", "read", "status:write", "fork:write", "post:write", "media:write", "report:write"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export interface ApiTokenRecord {
  id: number;
  name: string;
  prefix: string;
  created: string;
  last_used: string | null;
  /** v2 fields; older responses leave them out. */
  scopes?: string[];
  expires?: string | null;
  revoked?: boolean | number | string | null;
}

export interface ApiErrorBody {
  error: string;
  hint?: string;
}

export class ApiRequestError extends Error {
  status: number;
  hint?: string;
  constructor(status: number, body: ApiErrorBody) {
    super(typeof body.error === "string" && body.error ? body.error : `Request failed (${status})`);
    this.status = status;
    this.hint = typeof body.hint === "string" ? body.hint : undefined;
  }
}

export interface CallOptions {
  /** Pin the report being viewed, including when its repo stops being main. */
  forkId?: number | null;
  /** Tracker token for CLI-style calls. Sent as `Authorization: Bearer`. */
  token?: string;
}

async function req<T>(path: string, init?: RequestInit, opts?: CallOptions): Promise<T> {
  if (opts?.forkId) path += `${path.includes("?") ? "&" : "?"}fork_id=${opts.forkId}`;
  const headers = new Headers(init?.headers);
  // Cookie-authenticated writes must be JSON (the API's CSRF check), body or not.
  const method = (init?.method ?? "GET").toUpperCase();
  if (init?.body !== undefined || (method !== "GET" && method !== "HEAD")) {
    headers.set("Content-Type", "application/json");
  }
  if (opts?.token) headers.set("Authorization", `Bearer ${opts.token}`);
  headers.set("X-Requested-With", "iosonand");
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiRequestError(0, { error: "Network error", hint: "Check your connection and try again." });
  }
  if (!res.ok) {
    let body: ApiErrorBody = { error: res.statusText || `Request failed (${res.status})` };
    try {
      const parsed = (await res.json()) as Partial<ApiErrorBody> | null;
      if (parsed && typeof parsed === "object" && typeof parsed.error === "string") {
        body = { error: parsed.error, hint: parsed.hint };
      }
    } catch {
      /* not JSON: keep the status text */
    }
    throw new ApiRequestError(res.status, body);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Split an error into a toast title and an optional hint. */
export function errorParts(err: unknown): { message: string; hint?: string } {
  if (err instanceof ApiRequestError) return { message: err.message, hint: err.hint };
  if (err instanceof Error && err.message) return { message: err.message };
  return { message: "Request failed" };
}

export function errorMessage(err: unknown): string {
  const { message, hint } = errorParts(err);
  return hint ? `${message}: ${hint}` : message;
}

/* SSR loaders. They run in the Worker (during SSR, or by RPC on client
 * navigation) and call the API route handlers in-process, so the pages get
 * exactly the shapes the API serves. Only public GETs go through here. */

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;
type Result<T> = { ok: true; data: T } | { ok: false; status: number };

async function serverGet<T>(
  mod: Promise<{ Route: unknown }>,
  path: string,
  params: Record<string, string> = {},
): Promise<Result<T>> {
  const { Route } = await mod;
  const handler = (Route as { options: { server?: { handlers?: { GET?: Handler } } } }).options.server
    ?.handlers?.GET;
  if (!handler) throw new Error(`no GET handler for ${path}`);
  const res = await handler({ request: new Request(new URL(path, "http://internal")), params });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, data: (await res.json()) as T };
}

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`Loading ${what} failed (${r.status})`);
  return r.data;
}

export interface Dashboard {
  areas: Area[];
  devices: Device[];
  forks: Fork[];
  /** The first page of each feed; the feeds load the rest on demand. */
  posts: Post[];
  postsTotal?: number;
  postsNext: number | null;
  changelog: ChangelogEntry[];
  changelogTotal?: number;
  changelogNext: number | null;
  deviceUpdates?: DeviceUpdate[];
}

export const FEED_PAGE = 50;

export const loadDashboard = createServerFn({ method: "GET" }).handler(async (): Promise<Dashboard> => {
  const { loadDashboardData } = await import("@/lib/devices");
  return (await loadDashboardData(FEED_PAGE)) as unknown as Dashboard;
});

export const loadDevice = createServerFn({ method: "GET" })
  .validator((input: { slug: string; repo?: string }) => ({ slug: String(input.slug), repo: input.repo ? String(input.repo) : undefined }))
  .handler(async ({ data: { slug, repo } }): Promise<{ device: Device | null; areas: Area[] }> => {
    const [res, areas] = await Promise.all([
      serverGet<{ device: Device }>(
        import("@/routes/api/devices.$slug"),
        `/api/devices/${encodeURIComponent(slug)}${repo ? "?repo=" + encodeURIComponent(repo) : ""}`,
        { slug },
      ),
      serverGet<{ areas: Area[] }>(import("@/routes/api/areas"), "/api/areas"),
    ]);
    if (!res.ok) {
      if (res.status === 404) return { device: null, areas: [] };
      throw new Error(`Loading device ${slug} failed (${res.status})`);
    }
    return { device: res.data.device, areas: must(areas, "areas").areas };
  });

/* Reads (client) */

export function listClaims(
  filters?: { device?: string; status?: ClaimStatus },
  opts?: CallOptions,
): Promise<{ claims: Claim[] }> {
  const q = new URLSearchParams();
  if (filters?.device) q.set("device", filters.device);
  if (filters?.status) q.set("status", filters.status);
  const s = q.toString();
  return req(`/api/claims${s ? `?${s}` : ""}`, undefined, opts);
}

export interface Takeover {
  id: number;
  device_slug: string;
  current_repo: string;
  replacement_repo: string;
  user_id: number;
  display_name: string;
  github_login: string | null;
  status: ClaimStatus | "withdrawn";
  note: string;
  created: string;
  updated: string;
}

export function listTakeovers(filter: "pending" | "mine"): Promise<{ takeovers: Takeover[] }> {
  return req(`/api/takeovers?${filter === "pending" ? "status=pending" : "user=me"}`);
}

export function requestTakeover(device: string, repo: string, current_fork_id: number, note: string): Promise<{ takeover: Takeover }> {
  return req("/api/takeovers", { method: "POST", body: JSON.stringify({ device, repo, current_fork_id, note }) });
}

export function decideTakeover(id: number, decision: "approve" | "reject" | "withdraw"): Promise<{ takeover: Takeover }> {
  return decision === "withdraw"
    ? req(`/api/takeovers/${id}`, { method: "DELETE" })
    : req(`/api/takeovers/${id}/${decision}`, { method: "POST" });
}

export function setResultSummary(slug: string, input: Partial<Pick<Device, "status" | "best_result" | "notes" | "ios_version" | "macos_version" | "tvos_version">>, opts: CallOptions) {
  return req(`/api/devices/${encodeURIComponent(slug)}`, { method: "PATCH", body: JSON.stringify(input) }, opts);
}

/* Writes */

export function setStatus(
  device: string,
  area: string,
  update: { state: AreaState; detail?: string; source?: string; os?: Os; os_version?: string },
  opts?: CallOptions,
): Promise<{ status: DeviceStatusEntry }> {
  return req(
    `/api/status/${encodeURIComponent(device)}/${encodeURIComponent(area)}`,
    { method: "PUT", body: JSON.stringify(update) },
    opts,
  );
}

export interface ForkInput {
  device_slug?: string | null;
  repo?: string;
  branch?: string;
  url?: string;
  best_result?: string;
  verified?: Verified;
  mode?: ForkMode;
  notes?: string;
}

export function addFork(input: ForkInput, opts?: CallOptions): Promise<{ fork: Fork }> {
  return req("/api/forks", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function updateFork(id: number, input: ForkInput, opts?: CallOptions): Promise<{ fork: Fork }> {
  return req(`/api/forks/${id}`, { method: "PATCH", body: JSON.stringify(input) }, opts);
}

export function setDeviceMainRepo(
  slug: string,
  main_repo: string | null,
  opts?: CallOptions,
): Promise<{ device: Device }> {
  return req(`/api/devices/${encodeURIComponent(slug)}`, { method: "PATCH", body: JSON.stringify({ main_repo }) }, opts);
}

export function addPost(
  input: { title: string; url: string; published?: string; note?: string },
  opts?: CallOptions,
): Promise<{ post: Post }> {
  return req("/api/posts", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function addClaim(
  input: { device_slug: string; note?: string },
  opts?: CallOptions,
): Promise<{ claim: Claim }> {
  return req("/api/claims", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function withdrawClaim(id: number, opts?: CallOptions): Promise<{ deleted: number }> {
  return req(`/api/claims/${id}`, { method: "DELETE" }, opts);
}

export function reviewClaim(
  id: number,
  decision: "approve" | "reject",
  opts?: CallOptions,
): Promise<{ claim: Claim }> {
  return req(`/api/claims/${id}/${decision}`, { method: "POST" }, opts);
}

/* Auth (cookie session) */

export function signup(
  input: { email: string; password: string; display_name?: string },
  opts?: CallOptions,
): Promise<{ user: User }> {
  return req("/api/auth/signup", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function login(
  input: { email: string; password: string },
  opts?: CallOptions,
): Promise<{ user: User }> {
  return req("/api/auth/login", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function changePassword(
  input: { current_password: string; new_password: string; revoke_tokens?: boolean },
  opts?: CallOptions,
): Promise<{ ok: true; sessions_ended: number; tokens_revoked: number }> {
  return req("/api/auth/password", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function requestPasswordReset(email: string, opts?: CallOptions): Promise<{ ok: true; hint: string }> {
  return req("/api/auth/password-reset", { method: "POST", body: JSON.stringify({ email }) }, opts);
}

export function confirmPasswordReset(
  input: { token: string; password: string },
  opts?: CallOptions,
): Promise<{ user: User; tokens_revoked: number }> {
  return req("/api/auth/password-reset/confirm", { method: "POST", body: JSON.stringify(input) }, opts);
}

export function logout(opts?: CallOptions): Promise<{ ok: true }> {
  return req("/api/auth/logout", { method: "POST" }, opts);
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
}

export async function me(opts?: CallOptions): Promise<Me> {
  const res = await req<{ user: User; maintains?: unknown; can_post?: unknown; maintains_repos?: unknown }>(
    "/api/auth/me",
    undefined,
    opts,
  );
  return {
    user: res.user,
    maintains: strings(res.maintains),
    can_post: typeof res.can_post === "boolean" ? res.can_post : undefined,
    maintains_repos: strings(res.maintains_repos),
  };
}

/* GitHub linking for a logged-in user: challenge, secret gist, link. */

export function ghChallenge(
  github_login: string,
  opts?: CallOptions,
): Promise<{ nonce: string; expires: string }> {
  return req("/api/auth/gh-challenge", { method: "POST", body: JSON.stringify({ github_login }) }, opts);
}

export function ghLink(gist_url: string, nonce: string, opts?: CallOptions): Promise<{ user: User }> {
  return req("/api/auth/gh-link", { method: "POST", body: JSON.stringify({ gist_url, nonce }) }, opts);
}

export function unlinkGithub(opts?: CallOptions): Promise<{ user: User }> {
  return req("/api/auth/unlink", { method: "POST" }, opts);
}

/* Tracker tokens */

export function listTokens(opts?: CallOptions): Promise<{ tokens: ApiTokenRecord[] }> {
  return req("/api/tokens", undefined, opts);
}

export interface MintedToken {
  token: string;
  meta?: ApiTokenRecord;
  /** Older responses call it record. */
  record?: ApiTokenRecord;
}

export function mintToken(
  input: { name?: string; scopes?: string[]; expires_in_days?: number | null },
  opts?: CallOptions,
): Promise<MintedToken> {
  return req(
    "/api/tokens",
    {
      method: "POST",
      body: JSON.stringify({
        name: input.name ?? "",
        scopes: input.scopes ?? ["all"],
        expires_in_days: input.expires_in_days ?? null,
      }),
    },
    opts,
  );
}

export function revokeToken(id: number, opts?: CallOptions): Promise<{ ok: true }> {
  return req(`/api/tokens/${id}`, { method: "DELETE" }, opts);
}

export function rotateToken(id: number, opts?: CallOptions): Promise<MintedToken> {
  return req(`/api/tokens/${id}/rotate`, { method: "POST" }, opts);
}

/* Repo ownership (v2) */

export type RepoClaimStatus = "pending" | "approved" | "rejected" | "expired";

export interface RepoClaim {
  id: number;
  user_id?: number;
  user?: UserRef | string | null;
  repo: string;
  fork_id?: number | null;
  device_slug?: string | null;
  method?: "owner" | "proof-file" | "admin" | string;
  nonce?: string;
  path?: string;
  status: RepoClaimStatus | string;
  created?: string;
  expires?: string | null;
  decided?: string | null;
  note?: string;
}

export function claimRepo(
  input: { repo: string; device?: string; new_device?: { name: string; model?: string; soc?: string }; note?: string },
  opts?: CallOptions,
): Promise<{
  claim: RepoClaim;
  fork?: Fork;
  already?: boolean;
  already_pending?: boolean;
  device_claim?: { status: "approved" | "pending"; claim_id: number | null; already?: boolean };
}> {
  return req("/api/repos/claim", { method: "POST", body: JSON.stringify(input) }, opts);
}

/** An account as the admin list shows it (GET /api/users). */
export interface AdminUser {
  id: number;
  display_name: string;
  email: string | null;
  github_login: string | null;
  is_admin: boolean;
  created: string;
  maintains: string[];
  maintains_repos: string[];
}

export function listUsers(opts?: CallOptions): Promise<{ users: AdminUser[]; total: number }> {
  return req("/api/users?limit=500", undefined, opts);
}

/** A phone or tablet from Google Play's device list (GET /api/catalog). */
export interface CatalogEntry {
  id: number;
  brand: string;
  name: string;
  display: string;
  codenames: string[];
  models: string[];
  tracked: string | null;
}

export async function searchCatalog(q: string, limit = 8, opts?: CallOptions): Promise<CatalogEntry[]> {
  const res: { catalog: CatalogEntry[] } = await req(`/api/catalog?q=${encodeURIComponent(q)}&limit=${limit}`, undefined, opts);
  return res.catalog;
}

/** A maintainer's update on a phone: text with photos and clips. */
export interface DeviceUpdate {
  id: number;
  device_slug: string;
  body: string;
  user: UserRef | null;
  created: string;
  media: Media[];
}

/** One of a phone's other notable features (migration 0014). */
export interface DeviceFeature {
  id: number;
  device_slug: string;
  name: string;
  os: Os | string;
  state: AreaState;
  detail: string;
  source: string;
  who: string;
  created: string;
  updated: string;
  /** Photos and clips linked to it. */
  media?: Media[];
}

type FeatureInput = { name?: string; state?: AreaState; detail?: string; source?: string; os?: Os };

export type GpuAccelInput = Partial<Pick<GpuAccel, "method" | "stack" | "fps_note" | "detail" | "source" | "os_version">> & {
  fps?: string;
  repos?: string[];
};

export function setGpuAccel(slug: string, input: GpuAccelInput, opts?: CallOptions): Promise<{ accel: GpuAccel }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/gpu`, { method: "PUT", body: JSON.stringify(input) }, opts);
}

export type AppleServicesInput = Partial<
  Pick<AppleServices, "auth_method" | "limitations" | "detail" | "source" | "os_version">
> & {
  signed_out?: string[] | string;
  signed_in?: string[] | string;
};

export function setAppleServices(
  slug: string,
  input: AppleServicesInput,
  opts?: CallOptions,
): Promise<{ apple_services: AppleServices }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/apple-services`, { method: "PUT", body: JSON.stringify(input) }, opts);
}

export function deleteAppleServices(slug: string, opts?: CallOptions): Promise<{ ok: true }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/apple-services`, { method: "DELETE" }, opts);
}

export function addFeature(slug: string, input: FeatureInput & { name: string }, opts?: CallOptions): Promise<{ feature: DeviceFeature }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/features`, { method: "POST", body: JSON.stringify(input) }, opts);
}

export function updateFeature(slug: string, id: number, input: FeatureInput, opts?: CallOptions): Promise<{ feature: DeviceFeature }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/features/${id}`, { method: "PATCH", body: JSON.stringify(input) }, opts);
}

export function deleteFeature(slug: string, id: number, opts?: CallOptions): Promise<{ ok: true }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/features/${id}`, { method: "DELETE" }, opts);
}

/** A public profile (GET /api/users/:id): never the email. */
export interface UserProfile {
  id: number;
  display_name: string;
  github_login: string | null;
  is_admin: boolean;
  created: string;
  maintains: string[];
  devices: Array<{ slug: string; name: string; image_url: string; soc: string; ios_version: string; works: number; boots: number }>;
  repos: Array<{ id: number; repo: string; device_slug: string | null; kind: string; base_project: string; best_result: string; since: string }>;
  recent: StatusChange[];
  features: number;
  views?: Views;
}

/** The /u/<param> of a profile: the GitHub login when linked, else the user id. */
export function profileParam(u: { id: number; github_login?: string | null }): string {
  return u.github_login || String(u.id);
}

/** Page views of a phone or profile (migration 0021). */
export interface Views {
  d7: number;
  d30: number;
  total: number;
}

/** GET /api/stats: what the Statistics page shows. */
export interface PublicStats {
  range: "7" | "30" | "all";
  since: string;
  totals: {
    devices: number;
    booting?: number;
    repos: number;
    maintainers: number;
    working_areas: number;
    gpu_accelerated: number;
    device_views: number;
    profile_views: number;
    searches: number;
    status_changes: number;
  };
  area_progress?: Array<{ slug: string; name: string; works: number; in_progress: number; broken: number }>;
  project_families?: Array<{ family: string; repos: number }>;
  gpu_methods?: Array<{ method: string; devices: number }>;
  most_viewed: Array<{ slug: string; name: string; image_url: string; views: number }>;
  most_searched: Array<{ slug: string; name: string; image_url: string; searches: number }>;
  search_terms: Array<{ term: string; searches: number }>;
  most_viewed_profiles: Array<{ id: number; label: string; github_login: string | null; views: number }>;
  most_updated: Array<{ slug: string; name: string; image_url: string; changes: number }>;
  top_contributors: Array<{ id: number | null; label: string; github_login: string | null; changes: number; phones: number }>;
  daily: Array<{ day: string; views: number; searches: number; status_changes: number }>;
}

export const loadStats = createServerFn({ method: "GET" })
  .validator((range: unknown) => (range === "7" || range === "all" ? range : "30") as "7" | "30" | "all")
  .handler(async ({ data: range }): Promise<PublicStats | null> => {
    const res = await serverGet<{ stats: PublicStats }>(import("@/routes/api/stats"), `/api/stats?range=${range}`);
    return res.ok ? res.data.stats : null;
  });

/**
 * Count one page view or search for the public statistics: once per page and
 * day in this browser, sent as a beacon so it never slows the page. Counts
 * only; nothing about the viewer is sent or stored.
 */
export function trackHit(kind: "device_view" | "profile_view" | "search", key: string): void {
  if (typeof window === "undefined" || !key) return;
  const mark = `iosonand.hit.${kind}.${key.toLowerCase()}.${new Date().toISOString().slice(0, 10)}`;
  try {
    if (window.localStorage.getItem(mark)) return;
    window.localStorage.setItem(mark, "1");
  } catch {
    /* storage blocked: count anyway, the server only keeps daily totals */
  }
  const body = JSON.stringify({ kind, key });
  try {
    if (navigator.sendBeacon?.("/api/stats/hit", new Blob([body], { type: "application/json" }))) return;
  } catch {
    /* fall through to fetch */
  }
  void fetch("/api/stats/hit", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {});
}

export const loadUserProfile = createServerFn({ method: "GET" })
  .validator((id: unknown) => String(id))
  .handler(async ({ data: id }): Promise<UserProfile | null> => {
    if (!/^(\d{1,15}|[A-Za-z0-9][A-Za-z0-9-]{0,38})$/.test(id)) return null;
    const res = await serverGet<{ user: UserProfile }>(import("@/routes/api/users.$id"), `/api/users/${encodeURIComponent(id)}`, { id });
    return res.ok ? res.data.user : null;
  });

/** One status change on a phone (GET /api/devices/:slug/history). */
export interface StatusChange {
  id: number;
  device_slug: string;
  area_slug: string;
  area_name: string | null;
  os: Os | string;
  os_version: string;
  old_state: AreaState | null;
  state: AreaState;
  detail: string;
  source: string;
  who: string;
  created: string;
  /** Photos and clips linked to this change. */
  media?: Media[];
}

export function listStatusHistory(
  slug: string,
  offset = 0,
  limit = 20,
  opts?: CallOptions,
): Promise<{ history: StatusChange[]; total: number; next: number | null }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/history?limit=${limit}&offset=${offset}`, undefined, opts);
}

export function listDeviceUpdates(slug: string, offset = 0, opts?: CallOptions): Promise<{ updates: DeviceUpdate[]; total: number; next: number | null }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/updates?limit=10&offset=${offset}`, undefined, opts);
}

export function postDeviceUpdate(slug: string, body: string, mediaIds: number[], opts?: CallOptions): Promise<{ update: DeviceUpdate }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/updates`, { method: "POST", body: JSON.stringify({ body, media_ids: mediaIds }) }, opts);
}

export function deleteDeviceUpdate(slug: string, id: number, opts?: CallOptions): Promise<{ ok: true }> {
  return req(`/api/devices/${encodeURIComponent(slug)}/updates/${id}`, { method: "DELETE" }, opts);
}

/** Every device's slug and name (GET /api/devices?brief=1), for pickers. */
/** Every tracked phone's slug and name, page by page (for pickers). */
export async function listDeviceNames(opts?: CallOptions): Promise<Array<{ slug: string; name: string }>> {
  const out: Array<{ slug: string; name: string }> = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const res: { devices: Array<{ slug: string; name: string }>; next?: number | null } = await req(
      `/api/devices?brief=1&limit=500&offset=${offset}`,
      undefined,
      opts,
    );
    out.push(...res.devices);
    offset = res.next ?? null;
    if (!res.devices.length) break;
  }
  return out;
}

/** Add a collaborator to a repo you maintain, by their GitHub login. */
export function addRepoMaintainer(forkId: number, githubLogin: string, opts?: CallOptions): Promise<{ fork: Fork; already?: boolean }> {
  return req(`/api/forks/${forkId}/maintainers`, { method: "POST", body: JSON.stringify({ github_login: githubLogin }) }, opts);
}

/** A tracked repo by name, with its supported phones; null when it is not tracked. */
export async function getForkByRepo(repo: string, opts?: CallOptions): Promise<Fork | null> {
  const res: { forks: Fork[] } = await req(`/api/forks?repo=${encodeURIComponent(repo)}&limit=1`, undefined, opts);
  return res.forks[0] ?? null;
}

/**
 * Add a phone to a repo you maintain ("claimed" support). You become the
 * phone's maintainer at once when nobody maintains it, else an admin decides.
 */
export function addRepoPhone(
  forkId: number,
  device: string,
  opts?: CallOptions,
): Promise<{ fork: Fork; device_claim?: { status: "approved" | "pending"; claim_id: number | null; already?: boolean } }> {
  return req(`/api/forks/${forkId}/devices`, { method: "POST", body: JSON.stringify({ device_slug: device, support: "claimed" }) }, opts);
}

export function verifyRepoClaim(id: number, opts?: CallOptions): Promise<{ claim: RepoClaim; fork?: Fork }> {
  return req(`/api/repos/claim/${id}/verify`, { method: "POST" }, opts);
}

export function listRepoClaims(status?: RepoClaimStatus, opts?: CallOptions): Promise<{ claims: RepoClaim[] }> {
  return req(`/api/repos/claims${status ? `?status=${status}` : ""}`, undefined, opts);
}

export function reviewRepoClaim(
  id: number,
  decision: "approve" | "reject",
  opts?: CallOptions,
): Promise<{ claim: RepoClaim }> {
  return req(`/api/repos/claims/${id}/${decision}`, { method: "POST" }, opts);
}

/* Media (v2) */

export function listMedia(
  filters: { device?: string; fork_id?: number; area?: string; limit?: number },
  opts?: CallOptions,
): Promise<{ media: Media[] }> {
  const q = new URLSearchParams();
  if (filters.device) q.set("device", filters.device);
  if (filters.fork_id) q.set("fork_id", String(filters.fork_id));
  if (filters.area) q.set("area", filters.area);
  if (filters.limit) q.set("limit", String(filters.limit));
  return req(`/api/media?${q}`, undefined, opts);
}

export function deleteMedia(id: number, opts?: CallOptions): Promise<unknown> {
  return req(`/api/media/${id}`, { method: "DELETE" }, opts);
}

/* App reports (the OneOS app's OneiOS problem reports). Metadata is public;
 * the log bundles are admin-downloadable only and are never linked here. */

export type ReportIssueState = "open" | "closed" | "completed" | "unknown";

export interface ReportMetrics {
  runtime_engine?: "xnu" | "gunyah" | "ikernel";
  duration_s?: number;
  fps?: { avg?: number | null; min?: number | null; max?: number | null; samples?: Array<{ t: number; v: number }> };
  temp?: {
    soc_avg_c?: number | null;
    soc_max_c?: number | null;
    case_max_c?: number | null;
    battery_max_c?: number | null;
    peak_level?: string | null;
    samples?: Array<{ t: number; soc?: number; case?: number; bat?: number }>;
  };
  battery?: {
    discharge_avg_ma?: number | null;
    discharge_peak_ma?: number | null;
    samples?: Array<{ t: number; ma?: number | null; state?: string }>;
  };
  faults?: {
    panics?: number;
    kernel_faults?: number;
    host_faults?: number;
    host_call_faults?: number;
    host_thread_faults?: number;
    jetsam?: number;
    crashes?: number;
    exit_reason?: string | null;
    first_panic?: string | null;
  };
  worked?: string[];
  failed?: Array<{ part: string; detail: string }>;
  config?: string[];
}

export interface Report {
  id: number;
  device_slug: string | null;
  device_model: string;
  device_name?: string | null;
  app_version: string;
  runtime_version: string;
  broken_excerpt: string;
  has_bundle: boolean;
  attested?: boolean;
  metrics?: ReportMetrics | null;
  issue_state: ReportIssueState;
  issue_url: string;
  issue_number: number | null;
  created_at: string;
}

export interface ReportDetail extends Report {
  works: string;
  broken: string;
  changed: string;
  settings: string[];
  redactions: Record<string, number>;
}

export type ReportSort = "newest" | "oldest" | "fps" | "faults";

/** The filters GET /api/reports takes (all optional). */
export interface ReportFilters {
  device?: string;
  runtime?: string;
  state?: ReportIssueState;
  q?: string;
  bundle?: "0" | "1";
  attested?: "0" | "1";
  sort?: ReportSort;
  limit?: number;
  offset?: number;
}

function reportQuery(f: ReportFilters): string {
  const q = new URLSearchParams();
  if (f.device) q.set("device", f.device);
  if (f.runtime !== undefined) q.set("runtime", f.runtime);
  if (f.state) q.set("state", f.state);
  if (f.q) q.set("q", f.q);
  if (f.bundle) q.set("bundle", f.bundle);
  if (f.attested) q.set("attested", f.attested);
  if (f.sort && f.sort !== "newest") q.set("sort", f.sort);
  if (f.limit) q.set("limit", String(f.limit));
  if (f.offset) q.set("offset", String(f.offset));
  return q.toString();
}

export function listReports(filters: ReportFilters, opts?: CallOptions): Promise<{ reports: Report[]; total?: number; next?: number | null }> {
  const s = reportQuery(filters);
  return req(`/api/reports${s ? `?${s}` : ""}`, undefined, opts);
}

const REPORT_STATE_VALUES: ReadonlyArray<ReportIssueState> = ["open", "closed", "completed", "unknown"];
const REPORT_SORT_VALUES: ReadonlyArray<ReportSort> = ["newest", "oldest", "fps", "faults"];

/** Parse report filters from untrusted input (route search params, server fn input). */
export function parseReportFilters(input: unknown): ReportFilters {
  const v = (input ?? {}) as Record<string, unknown>;
  const s = (k: string, max = 120) => (typeof v[k] === "string" && (v[k] as string).trim() ? (v[k] as string).trim().slice(0, max) : undefined);
  const state = s("state") as ReportIssueState | undefined;
  const sort = s("sort") as ReportSort | undefined;
  const flag = (k: string) => (v[k] === "0" || v[k] === "1" ? (v[k] as "0" | "1") : undefined);
  const off = typeof v.offset === "number" ? v.offset : typeof v.offset === "string" ? Number(v.offset) : 0;
  return {
    device: s("device"),
    runtime: typeof v.runtime === "string" ? v.runtime.trim().slice(0, 120) : undefined,
    state: state && REPORT_STATE_VALUES.includes(state) ? state : undefined,
    q: s("q", 100),
    bundle: flag("bundle"),
    attested: flag("attested"),
    sort: sort && REPORT_SORT_VALUES.includes(sort) ? sort : undefined,
    offset: Number.isInteger(off) && off > 0 ? off : undefined,
  };
}

/** One page of app reports for the /reports page (SSR loader). */
export const REPORTS_PAGE = 25;

export const loadReportsPage = createServerFn({ method: "GET" })
  .validator((input: unknown) => parseReportFilters(input))
  .handler(async ({ data }): Promise<{ reports: Report[]; total: number; next: number | null; offset: number; device?: string }> => {
    const res = await serverGet<{ reports: Report[]; total: number; next: number | null }>(
      import("@/routes/api/reports"),
      `/api/reports?${reportQuery({ ...data, limit: REPORTS_PAGE })}`,
    );
    if (!res.ok) return { reports: [], total: 0, next: null, offset: 0 };
    return { ...res.data, offset: data.offset ?? 0, ...(data.device ? { device: data.device } : {}) };
  });

/* Opt-in session performance telemetry (POST /api/telemetry from the app). */

export interface TelemetrySession {
  id: number;
  device_slug: string | null;
  device_model: string;
  device_name?: string | null;
  app_version: string;
  runtime_version: string;
  metrics?: ReportMetrics | null;
  /** Admins only. */
  settings?: string[];
  created_at: string;
}

export interface TelemetrySummary {
  device_key: string;
  device_slug: string | null;
  device_model?: string;
  device_name?: string | null;
  runtime_version: string;
  runtime_engine?: "xnu" | "gunyah" | "ikernel" | null;
  sessions: number;
  devices: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
  soc_max_c: number | null;
  battery_max_c: number | null;
  discharge_avg_ma: number | null;
  panics: number;
  kernel_faults: number;
  host_faults: number;
  jetsam: number;
  crashes: number;
  duration_s: number;
  last_at: string;
}

/** The newest telemetry sessions and per-(phone, runtime) aggregates for the /reports page (SSR loader). */
export const loadTelemetryPage = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const { device, runtime } = parseReportFilters(input);
    return { device, runtime };
  })
  .handler(async ({ data }): Promise<{ sessions: TelemetrySession[]; summary: TelemetrySummary[]; total: number }> => {
    const res = await serverGet<{ sessions: TelemetrySession[]; summary: TelemetrySummary[]; total: number }>(
      import("@/routes/api/telemetry"),
      `/api/telemetry?${reportQuery({ ...data, limit: 100 })}`,
    );
    if (!res.ok) return { sessions: [], summary: [], total: 0 };
    return res.data;
  });

/** One page of telemetry sessions (admins get samples and settings with their session cookie). */
export function listTelemetry(
  filters: { device?: string; runtime?: string; limit?: number; offset?: number },
  opts?: CallOptions,
): Promise<{ sessions: TelemetrySession[]; summary: TelemetrySummary[]; total: number; next: number | null }> {
  return req(`/api/telemetry?${reportQuery(filters)}`, undefined, opts);
}

export type StatsDays = 7 | 30 | 90;

export interface PhoneStats {
  key: string;
  device_slug: string | null;
  device_model: string;
  label: string;
  installs: number;
  sessions: number;
  reports: number;
  reports_open: number;
  reports_fixed: number;
  fps_avg: number | null;
  fps_min: number | null;
  fps_max: number | null;
  thermal_peaks: ThermalPeaks;
  panics: number;
  kernel_faults: number;
  host_faults: number;
  jetsam: number;
  crashes: number;
  duration_s: number;
  last_at: string;
}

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

/** GET /api/telemetry/stats: the reports dashboard (aggregates plus top_failed for admins). */
export interface TelemetryStats {
  days: StatsDays;
  since: string;
  device: string | null;
  runtime: string | null;
  options: GroupOptions;
  groups: PhoneRuntimeGroup[];
  totals: {
    installs: number;
    sessions: number;
    phones: number;
    fps_avg: number | null;
    fps_max: number | null;
    faults: number;
    reports: number;
    reports_open: number;
    reports_fixed: number;
    reports_closed: number;
    reports_pending: number;
    downloads: number;
  };
  phones: PhoneStats[];
  engines?: Array<{ runtime_engine: ReportMetrics["runtime_engine"] | null; sessions: number; fps_avg: number | null; fps_min: number | null; fps_max: number | null }>;
  runtimes: Array<{ runtime_version: string; devices: number; sessions: number; reports: number; fps_avg: number | null; fps_min: number | null; fps_max: number | null; thermal_peaks: ThermalPeaks; faults: number; last_at: string }>;
  apps: Array<{ app_version: string; devices: number; sessions: number; reports: number; last_at: string }>;
  daily: Array<{ day: string; sessions: number; new_installs: number; reports_open: number; reports_fixed: number; reports_closed: number; reports_pending: number }>;
  downloads: { repo: string; releases: ReleaseDownloads[]; total: number; apk: number; runtime: number; tool: number; fetched_at: string; note?: string };
  top_failed?: Array<{ part: string; count: number; devices: number; phones: string[] }>;
}

function statsQuery(f: { days?: StatsDays; device?: string; runtime?: string }): string {
  const q = new URLSearchParams();
  if (f.days && f.days !== 30) q.set("days", String(f.days));
  if (f.device) q.set("device", f.device);
  if (f.runtime !== undefined) q.set("runtime", f.runtime);
  const s = q.toString();
  return `/api/telemetry/stats${s ? `?${s}` : ""}`;
}

/** The dashboards from the browser (an admin session also gets top_failed). */
export function getTelemetryStats(f: { days?: StatsDays; device?: string; runtime?: string }, opts?: CallOptions): Promise<{ stats: TelemetryStats }> {
  return req(statsQuery(f), undefined, opts);
}

/** The public dashboards for /reports (SSR loader). */
export const loadTelemetryStats = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const v = (input ?? {}) as { days?: unknown; device?: unknown };
    const days: StatsDays = v.days === 7 || v.days === 90 ? v.days : 30;
    const { device, runtime } = parseReportFilters(input);
    return { days, device, runtime };
  })
  .handler(async ({ data }): Promise<TelemetryStats | null> => {
    const res = await serverGet<{ stats: TelemetryStats }>(import("@/routes/api/telemetry.stats"), statsQuery(data));
    return res.ok ? res.data.stats : null;
  });

/** One app report for /reports/$id (SSR loader; no bundle). */
export const loadReportPage = createServerFn({ method: "GET" })
  .validator((input: unknown) => {
    const v = (input ?? {}) as { id?: unknown };
    return { id: typeof v.id === "string" ? v.id : "" };
  })
  .handler(async ({ data }): Promise<{ report: ReportDetail | null }> => {
    if (!/^\d{1,15}$/.test(data.id)) return { report: null };
    const res = await serverGet<{ report: ReportDetail }>(
      import("@/routes/api/reports.$id"),
      `/api/reports/${data.id}`,
      { id: data.id },
    );
    if (!res.ok) return { report: null };
    return { report: res.data.report };
  });


/**
 * Upload one file with progress (XMLHttpRequest, since fetch has no upload
 * progress). Multipart: file, device, fork_id?, area?, caption?.
 */
export function uploadMedia(
  input: { file: Blob; filename: string; device: string; fork_id?: number | null; area?: string | null; caption?: string },
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ media: Media }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    // Text fields first: the API streams the body and reads them before the file.
    form.append("device", input.device);
    if (input.fork_id) form.append("fork_id", String(input.fork_id));
    if (input.area) form.append("area", input.area);
    if (input.caption) form.append("caption", input.caption);
    form.append("file", input.file, input.filename);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media");
    xhr.withCredentials = true;
    // A custom header a cross-site form cannot send; the API accepts cookie multipart writes with it.
    xhr.setRequestHeader("X-Requested-With", "iosonand");
    xhr.responseType = "text";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body && typeof body === "object") {
        resolve(body as { media: Media });
      } else {
        const b = (body ?? {}) as Partial<ApiErrorBody>;
        reject(
          new ApiRequestError(xhr.status, {
            error: typeof b.error === "string" ? b.error : `Upload failed (${xhr.status})`,
            hint: typeof b.hint === "string" ? b.hint : undefined,
          }),
        );
      }
    };
    xhr.onerror = () => reject(new ApiRequestError(0, { error: "Network error", hint: "Check your connection and try again." }));
    xhr.onabort = () => reject(new ApiRequestError(0, { error: "Upload cancelled" }));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(form);
  });
}

/* Paged feeds. The API pages with limit/offset and may add total and next;
 * an older API ignores offset, so pages are merged by id and paging stops
 * when a page brings nothing new. */

export interface Page<T> {
  items: T[];
  total?: number;
  /** Offset of the next page, or null when this was the last one. */
  next: number | null;
}

function nextOffset(body: Record<string, unknown>, offset: number, got: number, limit: number): number | null {
  const next = body.next;
  if (next === null) return null;
  if (typeof next === "number") return next;
  if (typeof next === "string") {
    const n = Number(new URL(next, "http://x").searchParams.get("offset"));
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const total = typeof body.total === "number" ? body.total : undefined;
  if (total !== undefined) return offset + got < total ? offset + got : null;
  return got >= limit ? offset + got : null;
}

async function page<T>(path: string, key: string, offset: number, limit: number): Promise<Page<T>> {
  const sep = path.includes("?") ? "&" : "?";
  const body = await req<Record<string, unknown>>(`${path}${sep}limit=${limit}&offset=${offset}`);
  const items = Array.isArray(body[key]) ? (body[key] as T[]) : [];
  return {
    items,
    total: typeof body.total === "number" ? body.total : undefined,
    next: nextOffset(body, offset, items.length, limit),
  };
}

export function listPostsPage(offset: number, limit = 50): Promise<Page<Post>> {
  return page<Post>("/api/posts", "posts", offset, limit);
}

export function listChangelogPage(offset: number, limit = 50): Promise<Page<ChangelogEntry>> {
  return page<ChangelogEntry>("/api/changelog", "changelog", offset, limit);
}

/** The label the API shows for a user on claims (display name, @login, user#id). */
export function claimLabelFor(user: User): string {
  if (user.display_name) return user.display_name;
  if (user.github_login) return `@${user.github_login}`;
  return `user#${user.id}`;
}

/** True when the claim belongs to this user (by id when the API sends it, else by label). */
export function isOwnClaim(claim: Claim, user: User): boolean {
  return claim.user_id !== undefined ? claim.user_id === user.id : claim.user === claimLabelFor(user);
}

/* ------------------------------------------------------------------ */
/* Admin-only private OneOS device profile & session submissions       */
/* ------------------------------------------------------------------ */

import type { LogVerificationResult, ProfileInfo, SessionInfo } from "@/lib/deviceProfileVerify";

export interface AdminDeviceProfileSummary {
  id: number;
  report_id: number | null;
  kind: string;
  device_slug: string | null;
  device_name: string | null;
  device_model: string;
  app_version: string;
  runtime_version: string;
  runtime_engine: string;
  form_factor: string;
  matched_base: string;
  soc: string;
  boot_verified: boolean;
  returned_cleanly: boolean;
  warnings_count: number;
  warnings: string[];
  has_bundle: boolean;
  bundle_bytes: number;
  bundle_sha256: string;
  report_issue_number: number | null;
  report_issue_url: string;
  report_issue_state: string | null;
  created_at: string;
}

export interface AdminDeviceProfileDetail extends AdminDeviceProfileSummary {
  device_fp: string;
  key_prefix: string;
  profile_info: ProfileInfo;
  session_info: SessionInfo;
  log_verification: LogVerificationResult;
  redactions: Record<string, number>;
  updated_at: string;
}

export interface AdminDeviceProfilesResponse {
  profiles: AdminDeviceProfileSummary[];
  filter_options: {
    form_factors: string[];
    kinds: string[];
    bases: string[];
    socs: string[];
  };
  total: number;
  limit: number;
  offset: number;
  next: number | null;
}

export interface AdminDeviceProfileFilters {
  q?: string;
  form_factor?: string;
  base?: string;
  soc?: string;
  boot_verified?: string;
  kind?: string;
  report_id?: string | number;
  limit?: number;
  offset?: number;
}

export function listAdminDeviceProfiles(
  filters: AdminDeviceProfileFilters = {},
  opts?: CallOptions,
): Promise<AdminDeviceProfilesResponse> {
  const sp = new URLSearchParams();
  if (filters.q) sp.set("q", filters.q);
  if (filters.form_factor) sp.set("form_factor", filters.form_factor);
  if (filters.base) sp.set("base", filters.base);
  if (filters.soc) sp.set("soc", filters.soc);
  if (filters.boot_verified !== undefined && filters.boot_verified !== "") sp.set("boot_verified", filters.boot_verified);
  if (filters.kind) sp.set("kind", filters.kind);
  if (filters.report_id !== undefined && filters.report_id !== "") sp.set("report_id", String(filters.report_id));
  if (filters.limit != null) sp.set("limit", String(filters.limit));
  if (filters.offset != null) sp.set("offset", String(filters.offset));
  const qs = sp.toString();
  return req(`/api/admin/device-profiles${qs ? `?${qs}` : ""}`, undefined, opts);
}

export function getAdminDeviceProfile(
  id: number | string,
  opts?: CallOptions,
): Promise<{ profile: AdminDeviceProfileDetail }> {
  return req(`/api/admin/device-profiles/${encodeURIComponent(String(id))}`, undefined, opts);
}

export function deleteAdminDeviceProfile(
  id: number | string,
  opts?: CallOptions,
): Promise<{ deleted: number }> {
  return req(`/api/admin/device-profiles/${encodeURIComponent(String(id))}`, { method: "DELETE" }, opts);
}
