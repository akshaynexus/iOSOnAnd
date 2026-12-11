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

The OneOS app files OneiOS problem reports with log bundles (`POST /api/reports`); the tracker
opens one GitHub issue per report on `akshaynexus/OneiOS`. The issue is created by a
**fine-grained personal access token held on the Worker** — never a GitHub token in the app.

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
- `GET /api/reports/{id}` refreshes `issue_state` at most every 10 minutes (using the token when
  set, so the anonymous rate limit is not burned). Closed with `state_reason: completed` maps to
  `completed` — the reported -> fixed signal on the tracker.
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
the config and the settings. The /reports page shows the summary table and trend charts under
"Performance telemetry".

## Rate limits

The limits on `/docs/permissions` are Workers rate-limit bindings (`ratelimits` in
`wrangler.jsonc`, mirrored in `src/lib/ratebuckets.ts`). They count per Cloudflare location, so
they are approximate. A logged-in admin is not counted for writes, uploads or calls out to GitHub
and Reddit.

## Media bucket

Uploads go to the R2 bucket `iosonand-media` (binding `MEDIA`). `vite dev` uses the emulated R2
under `.wrangler/state`, so uploads work locally with no setup. For a new deploy, create the
bucket once: `wrangler r2 bucket create iosonand-media`.

## Data

`seed/seed.json` holds the starting data, loaded into an empty database by `bun run dev`
(`scripts/setup-local.mjs`); `node scripts/seed-export.mjs` writes the local database back into
it. `scripts/sync-catalog.mjs [--local|--remote]` reloads the device catalog.
