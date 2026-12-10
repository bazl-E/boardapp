# Deploy checklist: boardapp

Date: 2026-12-09  Commit: see `git log -1 -- replica/deploy.md`  Go from user: **not yet**

Target: one Cloudflare Worker with Static Assets, D1 and a Durable Object, on
`https://boardapp.<your-subdomain>.workers.dev` (free plan). Nothing has been deployed and no cloud
resource exists yet. Every account step below is yours: sign in, create, paste. The config, scripts and
checks are ready.

## Preflight (all must pass)

| check | result |
| --- | --- |
| e2e suite green | **rerun before go.** Last run 90 passed / 90 at `ec63724` (build-log). Not rerun here: the UX worker was editing `app/` and `e2e/` at the time. Run `npx playwright test` once their work is committed. |
| no open S1 or S2 bugs | **fails as recorded.** `replica/bugs.md` has no Status line for BUG-06 (S2, list view sort), BUG-07, BUG-08 (S3), BUG-09 (S4). Fix BUG-06 or mark it fixed with its commit. |
| parity: all must-haves done | **not measurable yet.** `parity.py replica/features.csv` prints 0 of 44 because the `clone` column is still `no` on every row (never filled in). Update the column, then rerun. |
| rebrand sweep clean | **cannot run:** there is no `replica/brand.json`. Create it (replica-brand), then `sweep.py . --config replica/brand.json` must exit 0. |
| store listing | not applicable (web app only, no store build). |
| production build | Worker bundle passes: `npx wrangler deploy --dry-run --env production` (bindings DB, SPACE_ROOM, ASSETS, APP_URL). The full `pnpm build` runs inside `scripts/deploy.sh`, which also refuses to deploy if `app/build/_headers` or the CSP meta tag is missing. |
| Worker tests and typecheck | `pnpm --filter worker test` 146 passed (14 files, including the new `test/production.test.ts`); `pnpm --filter worker typecheck` clean. |
| privacy policy and terms live | **missing.** No privacy or terms route in `app/src/routes`. Processors to list: Cloudflare (hosting, D1), GitHub (sign-in, all work data), browser push services (Google FCM, Mozilla, Apple) for push. |
| account deletion works | `DELETE /api/me` exists (deletes our rows, revokes the GitHub grant); check it on the live site. |
| favicon, titles, OG image are yours | favicon is ours; `<title>` is "boardapp"; no OG image yet (optional for a private tool). |

## Production safety (checked 2026-12-09)

- `DEV_MODE` is the Worker's only dev switch, and its only effect is `dev: true` in `/api/health`. It is
  not in `env.production` (and `scripts/deploy.sh` refuses to deploy if it appears there or as a secret).
- With `DEV_MODE` unset, `/api/health` has no `dev` field, so `/dev/smoke` shows only "This page only exists
  in development builds or when the API runs with DEV_MODE" and runs nothing (it decides from `import.meta.env.DEV`,
  false in the production build, and `/api/health`). Pinned by `worker/test/production.test.ts`.
- Session cookies: on https the Worker only reads and sets `__Host-session` (Secure, HttpOnly); the plain
  `session` cookie is accepted only on `http://localhost`. The OAuth state cookie is Secure on https. Tested.
- OAuth `redirect_uri` is built from the request origin: `https://boardapp.<subdomain>.workers.dev/api/auth/callback`. Tested.
- API responses (`/api/*`, errors included) carry the API CSP (`default-src 'none'`), X-Frame-Options DENY,
  nosniff, no-referrer, Permissions-Policy, COOP, and HSTS on https. Tested.
- Static pages are served by the assets layer without the Worker. `app/static/_headers` (copied into
  `app/build`) sets the same headers plus `frame-ancestors 'none'`; the full page policy is the hashed CSP meta
  tag from `svelte.config.js` `kit.csp`. `scripts/deploy.sh` checks both after the build and curls the home
  page for X-Frame-Options after the deploy.
- Secrets live only in `wrangler secret put`; `.dev.vars` is never uploaded by `wrangler deploy`.

### Follow-ups for `app/` (owned by the UX worker, not done here)

1. `app/static/_headers` has no `Strict-Transport-Security`. Not needed on `*.workers.dev` (the whole `.dev`
   domain is HSTS-preloaded), but add `Strict-Transport-Security: max-age=31536000; includeSubDomains` before
   moving to a custom domain.
2. The `/dev/smoke` page code still ships in the production bundle (locked, see above). Optional: leave the
   route out of production builds.
3. The checked-in working copy of `app/build` was stale when checked (built before `_headers` and `kit.csp`
   landed). Harmless because `scripts/deploy.sh` rebuilds, but never deploy with a bare `wrangler deploy`.

## Production services

- [ ] separate production D1 database `boardapp` (step 2); migrations run by `scripts/deploy.sh`; D1 Time
      Travel gives 7 days of point-in-time restore on the free plan
- [ ] secrets set (names match `.dev.vars` minus `DEV_MODE`, step 4)
- [ ] Stripe: not used
- [ ] OAuth: a separate production GitHub OAuth app with the production callback (step 3)
- [ ] email: not used (in-app inbox and browser push)

## Domain

`*.workers.dev` for now: no DNS, HTTPS automatic. Custom domain later: see the last section.

## Watch

- [ ] errors: Workers Logs (observability is on in `wrangler.jsonc`) and `npx wrangler tail --env production`
- [ ] uptime: a free monitor (for example UptimeRobot) on `/api/health`
- [ ] analytics: Cloudflare Web Analytics (cookie-free) if wanted
- [ ] core flow on the live site, desktop and phone: sign in, create a space, drag a card, comment, push

---

# Runbook (about 15 minutes)

Run everything from the repo root (`boardapp/`). Wrangler is the project's own copy, so use `npx wrangler`.

## 1. Sign in to Cloudflare

```sh
npx wrangler login
```

A browser opens; sign in and allow. Then find your workers.dev subdomain: Cloudflare dashboard, **Workers &
Pages**, the "Subdomain" shown on the right (on a new account, the first visit asks you to choose one). Your
app URL is `https://boardapp.<subdomain>.workers.dev`.

## 2. Create the production database and fill in the config

```sh
npx wrangler d1 create boardapp
```

It prints a `database_id`. In `wrangler.jsonc`, under `env.production`:

- replace `REPLACE-WITH-PRODUCTION-D1-ID` with that id (leave the top-level `0000...` id alone: it is local dev);
- replace `REPLACE-SUBDOMAIN` in `APP_URL` with your subdomain.

Commit that change. `scripts/deploy.sh` refuses to run while any placeholder is still there (see 2b).

### 2b. KV namespace for the MCP OAuth server (replica/mcp.md)

```sh
npx wrangler kv namespace create OAUTH_KV
```

It prints an `id`. Replace `REPLACE-WITH-PRODUCTION-KV-ID` under `env.production.kv_namespaces` with it (the
top-level `0000...` id is local dev; `wrangler dev` keeps local KV on disk). KV is on the free plan. Nothing else
is needed for MCP: it uses the same GitHub OAuth app and the same registered callback `/api/auth/callback` (an MCP
connection's state starts with `mcp.`, so the Worker tells it apart from sign-in). Do not register a second callback.

`scripts/deploy.sh` refuses to run while `env.production` still has any `REPLACE-...` value (D1 id, KV id,
`APP_URL` subdomain) or an all-zero D1 or KV id (the local dev ids), and prints each one with its line number.

### 2c. Database migrations, including `0004_mcp.sql`

The production database needs every file in `worker/migrations/` (0001 to 0004: `0003_automation_consent.sql`
for webhook automation consent, `0004_mcp.sql` for the MCP grants and audit tables). `scripts/deploy.sh` applies
them in step 7 (`wrangler d1 migrations apply boardapp --remote --env production`, confirm with `y`); D1 records
what ran, so it only applies new ones. To check by hand before or after:

```sh
npx wrangler d1 migrations list boardapp --remote --env production
```

Locally (`wrangler dev`): `pnpm db:migrate:local`. Without 0004 the Connected apps page and every MCP sign-in fail
with a D1 "no such table" error.

### 2d. Connect an AI assistant (after the deploy)

The MCP connector URL is the app URL plus `/mcp`:

```
https://boardapp.<subdomain>.workers.dev/mcp
```

- claude.ai or Claude Desktop: Settings, Connectors, Add custom connector, paste that URL, Connect. Our consent
  screen opens (pick scopes and spaces), then GitHub's. Claude.ai cannot reach `localhost`, so this needs the
  deployed URL.
- Claude Code: `claude mcp add --transport http boardapp https://boardapp.<subdomain>.workers.dev/mcp`, then
  `/mcp` to sign in.
- Check: `curl -s https://boardapp.<subdomain>.workers.dev/.well-known/oauth-protected-resource/mcp` returns JSON
  naming that `/mcp` resource, and `curl -si -X POST .../mcp` answers `401` with a `WWW-Authenticate` header.
- People see and revoke connections under profile menu, Connected apps. Full details: replica/mcp.md.

## 3. Create the production GitHub OAuth app

GitHub, **Settings, Developer settings, OAuth Apps, New OAuth App** (keep the development app as it is):

- Application name: `boardapp`
- Homepage URL: `https://boardapp.<subdomain>.workers.dev`
- Authorization callback URL: `https://boardapp.<subdomain>.workers.dev/api/auth/callback`
- Enable Device Flow: off

Register it, copy the **Client ID**, then **Generate a new client secret** and keep that page open for step 4.

## 4. Set the production secrets

Each command prompts for the value; paste it and press Enter. The first one asks whether to create the
`boardapp` Worker: answer yes (it creates an empty Worker that only holds the secrets until the deploy).

```sh
npx wrangler secret put GITHUB_CLIENT_ID --env production
```

```sh
npx wrangler secret put GITHUB_CLIENT_SECRET --env production
```

The next ones are generated and piped straight in, so they never show on screen:

```sh
node scripts/gen-keys.mjs session | npx wrangler secret put SESSION_KEY --env production
```

```sh
node scripts/gen-keys.mjs webhook | npx wrangler secret put WEBHOOK_SECRET --env production
```

VAPID (Web Push) needs a matching public and private key, so generate the pair once into a private temp file:

```sh
V=$(mktemp) && node scripts/gen-keys.mjs vapid > "$V" \
  && sed -n 1p "$V" | npx wrangler secret put VAPID_PUBLIC_KEY --env production \
  && sed -n 2p "$V" | npx wrangler secret put VAPID_PRIVATE_KEY --env production; rm -f "$V"
```

The subject is a contact for the push services (your own address or site):

```sh
npx wrangler secret put VAPID_SUBJECT --env production
```

(type `mailto:you@yourdomain` when prompted). Never set `DEV_MODE` in production. Check the names:

```sh
npx wrangler secret list --env production
```

Seven names: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, SESSION_KEY, WEBHOOK_SECRET, VAPID_PUBLIC_KEY,
VAPID_PRIVATE_KEY, VAPID_SUBJECT. Keep SESSION_KEY stable: changing it signs everyone out and makes stored
GitHub tokens unreadable.

## 5. Deploy

```sh
scripts/deploy.sh
```

It stops at the first failure. In order: placeholders filled (D1 id, KV id, subdomain; each one left is printed) and no `DEV_MODE`, `wrangler whoami`, the seven
secrets present (names only), `pnpm -r typecheck`, `pnpm -r test`, `pnpm build` plus checks for
`app/build/_headers` and the CSP meta tag, `wrangler d1 migrations apply boardapp --remote --env production`
(confirm with `y`; this applies `0004_mcp.sql` the first time), `wrangler deploy --env production`, then `curl` of `/api/health` (must be `ok:true` and
not `dev:true`) and of the home page headers. Then open the app URL and sign in, and connect an assistant (step 2d).

## 6. Free-plan limits to watch

From `replica/architecture.md` (checked 2026-12-09). Usage is in the dashboard under the Worker's Metrics
and under D1.

| limit | value | what uses it |
| --- | --- | --- |
| Worker requests | 100,000 a day | API calls only (static files are free); about 150 daily active users |
| Worker CPU | 10 ms per request | network waits do not count |
| Subrequests | 50 per request | GitHub calls; bulk work goes in browser-sent batches |
| Durable Objects | 100,000 requests and 13,000 GB-s a day | live board sockets (hibernating) |
| D1 | 5M rows read, 100k rows written a day, 5 GB | sessions, notifications, push subscriptions |
| Cron Triggers | 5 per account | one daily cleanup at 03:00 UTC |
| Static assets | 20,000 files, 25 MiB each | the SPA |

Past these, requests fail until the daily reset (00:00 UTC). Workers Paid ($5 a month) lifts them.

## 7. Roll back

List the versions, then roll back to the previous one (it asks for confirmation and a reason):

```sh
npx wrangler deployments list --env production
```

```sh
npx wrangler rollback --env production
```

A rollback restores code and config, not the database. Migrations here only add, so old code keeps working;
if data itself must go back, D1 Time Travel restores to a moment in the last 7 days:

```sh
npx wrangler d1 time-travel restore boardapp --env production --timestamp=2026-12-09T12:00:00Z
```

Live logs while checking:

```sh
npx wrangler tail --env production
```

## 8. Custom domain (optional, later)

1. Add the domain to Cloudflare (it must use Cloudflare DNS).
2. In `wrangler.jsonc`, `env.production`: add `"routes": [{ "pattern": "board.example.com", "custom_domain": true }]`
   and set `APP_URL` to `https://board.example.com`. Cloudflare creates the DNS record and certificate.
3. Change the production OAuth app's Homepage and callback URL to the new host
   (`https://board.example.com/api/auth/callback`). GitHub OAuth apps allow one callback host, so the
   workers.dev URL stops working for sign-in; set `"workers_dev": false` once the domain works.
4. Add HSTS to `app/static/_headers` first (follow-up 1 above).
5. Run `scripts/deploy.sh` again. Sessions are per host, so everyone signs in once more.
