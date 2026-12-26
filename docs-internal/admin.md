# Admin and operations

Kept out of the public docs.

## Admins

An admin is `users.is_admin = 1`. The bootstrap admin: logging in with exactly `ADMIN_EMAIL`
and `ADMIN_PASSWORD` (`.dev.vars` locally, Worker secrets in production) creates that account if
needed and makes it an admin. Another account is made an admin in the database:

```sh
wrangler d1 execute oneios-tracker --remote --command "UPDATE users SET is_admin = 1 WHERE github_login = 'LOGIN'"
```

Locally, `node cli.mjs login --admin` logs the CLI in as `ADMIN_EMAIL` / `ADMIN_PASSWORD` from
`.dev.vars`. The sync scripts (`scripts/sync-*.mjs --apply`) need an admin token: `TRACKER_TOKEN`
or that saved login.

## Review repo takeovers

In **Profile → Admin → Repo takeovers**, open the phone and the proposed report.
Check development and test evidence in the requester’s note. Approval switches
this phone’s default report and inherited edit access. The previous repo stays
linked with its evidence. A 409 calls for a refresh and another eligibility check.
Reject obsolete requests if a maintainer has joined or the replacement was unlinked.

```sh
node cli.mjs takeover-list --status pending
node cli.mjs takeover-approve <id>
node cli.mjs takeover-reject <id>
```

## Secrets and settings

| Name | What |
|---|---|
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the bootstrap admin |
| `PASSWORD_PEPPER` | HMAC key run over passwords before PBKDF2; never in the database |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | the GitHub OAuth App for "Continue with GitHub" (callback `<PUBLIC_URL>/api/auth/github/callback`) |
| `GITHUB_REPORTS_TOKEN` | a fine-grained PAT with Issues read and write on `akshaynexus/OneiOS` only: creates the app reports' issues (see below) |
| `REPORTS_IP_SALT` | the salt in `reports.ip_hash` (the per-IP report rate limit); the raw IP is never stored. Falls back to `PASSWORD_PEPPER` |
| `REPORTS_PER_KEY_PER_DAY` | optional override for the per-key 24 h report quota (default `200`, for a shared app key) |
| `MAIL_FROM`, `PUBLIC_URL` | password-reset mail sender and the site's origin |
| `RATE_LIMITS` | `off` turns the rate limits off (tests) |

`.dev.vars.example` lists them with empty values; `.dev.vars` (git-ignored) holds the local ones,
`wrangler secret put NAME` the production ones.

## App reports (`GITHUB_REPORTS_TOKEN`)

The OneOS app files OneiOS problem reports with log bundles (`POST /api/reports`). The tracker
opens one GitHub issue per accepted report on `akshaynexus/OneiOS`. The issue is created by a
**fine-grained personal access token held on the Worker** — never a GitHub token in the app.

The tracker rejects known unsupported devices and explicit hardware Metal capability failures
before storing a report or bundle (422, `unsupported_gpu`). It also checks report metadata
before opening an issue. Skip manual retries for older reports of this failure. For Mali,
refer to [OneiOS #549](https://github.com/akshaynexus/OneiOS/issues/549).

Create it once:

1. GitHub -> Settings -> Developer settings -> Fine-grained personal access tokens -> Generate.
2. Repository access: **only** `akshaynexus/OneiOS`. Permissions: **Issues: Read and write**
   (nothing else; metadata read comes with it).
3. `wrangler secret put GITHUB_REPORTS_TOKEN` (and the same value into `.dev.vars` locally).

What it changes:

- With the token, `POST /api/reports` opens the issue (title `[app-report] …`, label `app-report`,
  best effort — a missing label is ignored by GitHub) and answers 201. The report's
  `issue_state` starts `open`.
- Without it, or when GitHub fails, the report is still stored and the answer is 202 with a
  `warning`; `issue_state` stays `unknown`. There is no retry job: re-filing is rate-limited, and
  a sync only refreshes the state of a report that already has an issue — attaching a missing
  issue to a stored report is a manual `UPDATE reports SET issue_number = …, issue_url = …,
  issue_state = 'open', issue_synced_at = <now>` until a retry endpoint exists.
- The Worker checks GitHub every 10 minutes. Its first run checks historical issues too.
  Later runs fetch changes since the last successful pass, recorded in `github_cache` under
  `issues:akshaynexus/OneiOS`. Failed pages retry on the next run. The sync matches by issue
  number regardless of label and ignores pull requests. It reuses the existing token when set.
- Closing as completed marks every linked report Fixed. Other closures show Closed.
  Reopening restores Reported. A detail read also refreshes a link older than 10 minutes.
- Rotate: put a new token the same way; the old one stops working on GitHub's expiry date.

The log bundles go to the R2 bucket `iosonand-media` under the key prefix `reports/`. That prefix
is refused by the public `/media/<key>` route; the only way in is `GET /api/reports/{id}/bundle`
as an admin (session) or with a key of an admin. `reports.ip_hash` is a salted SHA-256 of the
caller IP, for the 3-per-IP-per-hour report limit only; the raw IP is never stored.

## Session telemetry (`POST /api/telemetry`)

Opt-in performance telemetry from the OneOS app ("Share performance telemetry" in its report
settings, off by default). After each OneiOS session the app runs `oneios-tool serve
report-attest` on the phone, which extracts the session's FPS, temperatures, battery discharge and
fault counts from the redacted `xnuhost.log` and solves the challenge from
`GET /api/reports/challenge` over the metrics' SHA-256; the app posts both with the same
`report:write` key it files reports with. A row (table `telemetry`, migration 0025) holds only
that summary, the versions, the phone and the switch lines: no free text, no bundle, no GitHub
issue. `(device_fp, metrics_sha256)` is unique, so a re-send is a 200 `duplicate`. Quotas: 48
sessions per device per 24 h, 30 per IP per hour.

`GET /api/telemetry` (public) lists the newest sessions with their public aggregates and a
`summary` per (phone, runtime version): average and minimum FPS, peak SoC and battery
temperature, average discharge and fault totals. Admins also get the samples, the failed lines,
the config and the settings. `?device=` on both lists takes a tracked slug or, for a phone the
tracker does not know, the device model the app sent.

### Missing telemetry engines

Some older tracker builds omitted `runtime_engine` from stored metrics. Run
`node scripts/restore-telemetry-engines.mjs --remote` to count exact matches against the
original attested SHA-256. Add `--apply` to restore only verified missing values. Each batch
checks the row ID, original hash and absence of an engine again before updating. The script
does not infer engines from the phone, version or current settings. Legacy uploads without
an engine and uploads that cannot be reproduced byte for byte remain unchanged.

## Reports dashboards (`GET /api/telemetry/stats`)

`GET /api/telemetry/stats?days=30&device=KEY&runtime=VERSION` feeds /reports.
Choose a phone, a runtime or both. An empty `runtime=` matches uploads missing a version.
The dashboard starts at 7 days. The API defaults to 30 days and also accepts 7 or 90. Totals cover all time.
D1 aggregates the data before sending it to the Worker.

- `groups[]` includes report and fixed counts per phone and runtime, including report-only pairs.
  `options` lists all phones and versions for the two filters. Downloads are global.

- `totals`: installs (distinct anonymous `device_fp` across telemetry rows and attested reports),
  sessions, phones, average and highest FPS, faults, reports by state, release downloads.
- `phones[]`: per phone group (`key` = the tracked slug, else the device model the app sent, else
  `unknown`; the same value works as `?device=` here and on the report and telemetry lists):
  installs, sessions, reports (open, fixed), average, minimum and highest FPS, panics, kernel faults, host
  faults, jetsam, crashes.
- `runtimes[]` and `apps[]`: distinct devices per runtime and app version (adoption), sessions,
  reports, and FPS and faults per runtime.
- `daily[]` over the range: sessions, new installs (devices first seen that day) and reports per
  issue state.
- `downloads`: the `akshaynexus/OneiOS` release download counts per release and per asset kind
  (APK, runtime package `oneios-runtime-*`, `oneios-tool-*`, other; `.sha256` and other checksum
  files are not counted).
- `top_failed[]` (admins only): the most common `metrics.failed[].part` across sessions and
  reports, with how many devices and which phones.

Public output is counts and averages only: never a fingerprint, an IP hash, a key, a bundle key,
settings, failed lines or samples. `GET /api/reports/{id}` returns `settings: []` to non-admins
(the reporter still gets them back from `POST /api/reports`).

### GitHub download cache (table `github_cache`, migration 0026)

The download counts come from `GET https://api.github.com/repos/akshaynexus/OneiOS/releases` (up to
3 pages of 100), sent with `GITHUB_REPORTS_TOKEN` when it is set and unauthenticated otherwise, with
a 4 s timeout. The summarized counts (not GitHub's reply) are stored in D1 under the key
`releases:akshaynexus/OneiOS` with `fetched_at`, `checked_at` and the last `error`. A request asks
GitHub only when the last check is over 1 hour old (10 minutes after a failed check), so page views
never hammer GitHub. When GitHub is unreachable the last counts are served with a `note`; with no
counts yet the list is empty and the note says why. Without migration 0026 the endpoint still
answers, with an empty list and a note to apply it. To force a refresh, delete the row:

    wrangler d1 execute oneios-tracker --remote --command "DELETE FROM github_cache WHERE key = 'releases:akshaynexus/OneiOS'"

### Pages

- /reports uses shared device and runtime filters. Overview shows all-time totals, a daily
  activity chart, sortable device or runtime rankings and global release downloads. Performance
  compares average and highest FPS across runtimes. Rankings group by device, runtime or engine.
  Reports supports search, state and sort filters with 25 results per page.
  Recent runs and Temperatures show case, battery and SoC peaks for up to 20 uploads.
  Toggle sensors or inspect an upload with the pointer, touch or the keyboard slider.
  Gaps indicate missing readings. A run needs no FPS reading to appear.
  Device and engine comparisons aggregate uploaded sessions for the selected device and runtime.
  The date control bounds daily charts and the recent session trend. The route file is
  `src/routes/reports.index.tsx` so that /reports/{id} is its own page, not a child of the list.
- /reports/{id}: a header card (state, attestation, issue link, phone, versions), session
  telemetry and the report text. Admins also see settings, the bundle download and any sampled
  session timeline. The chart aligns FPS and temperature on elapsed time. Hover, tap or use the
  sample slider to compare the nearest recorded readings with their original timestamps. The
  60/90/120 FPS guide counts sampled readings below the selected value; the count is independent
  of the full-session minimum and average. Public report details show aggregate telemetry.
- Signed-in admins use /reports?tab=reports for bundle and attestation filters, one-click
  bundle downloads and issue links. /reports?tab=sessions shows common failed parts and
  20 sessions per page. Expand a session for its build, samples, failed parts and settings.
  The profile Admin tab handles claims and accounts.

`GET /api/reports` takes `state` (open, closed, completed, unknown, a comma list; `fixed` =
completed), `q` (text, versions, `#id` or issue number), `bundle=1|0`, `attested=1|0` and
`sort=newest|oldest|fps|faults` next to `device`, `limit` and `offset`.

## Rate limits

The limits on `/docs/permissions` are Workers rate-limit bindings (`ratelimits` in
`wrangler.jsonc`, mirrored in `src/lib/ratebuckets.ts`). They count per Cloudflare location, so
they are approximate. A logged-in admin is not counted for writes, uploads or calls out to GitHub
and Reddit.

## Media bucket

Uploads go to the R2 bucket `iosonand-media` (binding `MEDIA`). `vite dev` uses the emulated R2
under `.wrangler/state`, so uploads work locally with no setup. For a new deploy, create the
bucket once: `wrangler r2 bucket create iosonand-media`.

## Private device profiles (table `device_profile_submissions`, migration 0031)

OneOS can submit private host profile and session info either standalone (`POST /api/device-profiles`)
or as an optional private sidecar (`profile_info`, `session_info`) inside `POST /api/reports`
(`X-OneiOS-Report` or JSON/multipart fields). Private profile data is never written to GitHub
issues or exposed on public `/api/reports` or `/reports/{id}` responses.

- **Standalone ingest (`POST /api/device-profiles`)**: requires `report:write` scope,
  `Content-Type: application/zip` (<= 100 MB), exact `Content-Length`, and base64 UTF-8 JSON in
  `X-OneiOS-Profile` (<= 64 KiB base64). Reuses `GET /api/reports/challenge` PoW
  (`oneios-report-v1:{nonce}:{device_fp}:{bundle_sha256}:{metrics_sha256}:{counter}`), enforces
  single-use nonces, verifies `sha256(zip) === attestation.bundle_sha256`, scans the decompressed
  ZIP for surviving identifiers, and inspects `redaction-manifest.txt`, `xnuhost-session.log`,
  `return.outcome`, and `summary.txt`. `kind="device_test"` rejects with 422 unless
  `xnuhost-session.log` proves iOS booted; `kind="session_profile"` stores unbooted profiles with
  `boot_verified=0` so maintainers can debug failed auto-profiles. Bundles live in R2 under the
  private `device-profiles/` prefix (refused by `/media/<key>`).
- **Admin-only API & UI**: `GET /api/admin/device-profiles`, `GET/DELETE /api/admin/device-profiles/{id}`,
  `GET /api/admin/device-profiles/{id}/bundle`, `/admin/profiles`, `/admin/profiles/{id}` (includes
  server log verification checklist and copyable Rust `host_device.rs` `Device` struct starter), and
  an admin-only section on `/reports/{id}` when linked.
- **CLI**: `node cli.mjs admin profiles`, `node cli.mjs admin profile <id>`,
  `node cli.mjs admin profile-bundle <id> [--out FILE]`.

## Data

`seed/seed.json` holds the starting data, loaded into an empty database by `bun run dev`
(`scripts/setup-local.mjs`); `node scripts/seed-export.mjs` writes the local database back into
it. `scripts/sync-catalog.mjs [--local|--remote]` reloads the device catalog.
