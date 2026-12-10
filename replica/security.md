# Security: how the board app protects people's GitHub access

Date: 2026-12-09 (security hardening worker). Reads [architecture.md](architecture.md) (principles 3 and 4), [review.md](review.md) (REV-01 to REV-33, all fixed or tracked there) and the code in `worker/src`.

**Full audit before open-sourcing (2026-12-10): [security-audit.md](security-audit.md)** (threat model, 28 findings, fixes with tests, decisions for the owner).

The rule everything below serves: **every GitHub call uses the signed-in person's own token, and that token never leaves the Worker.** The one place that cannot have a signed-in person (webhook automation) only acts for someone who said yes, in their name, visibly.

## 1. How tokens are stored

| what | where | how |
| --- | --- | --- |
| GitHub access token, refresh token (when GitHub issues expiring tokens) | D1 `sessions.token_ciphertext`, `refresh_ciphertext` | AES-256-GCM with `SESSION_KEY` (32 random bytes, a Worker secret), a fresh random 12-byte IV per write. A decrypt failure counts as signed out. |
| Session cookie | browser, `__Host-session` (plain `session` only on http://localhost) | 32 random bytes; HttpOnly, Secure, SameSite=Lax, Path=/. D1 stores only SHA-256 of it as the row id, so a database dump cannot be replayed as cookies. |
| OAuth state and PKCE verifier | short-lived `__Host-oauth` cookie | encrypted with `SESSION_KEY` (tamper-proof), expires in minutes, deleted on the callback. |
| App credentials (`GITHUB_CLIENT_SECRET`, `WEBHOOK_SECRET`, `SESSION_KEY`, VAPID private key) | Worker secrets (`wrangler secret put`), `.dev.vars` locally (git-ignored) | used only for the token exchange and refresh, the grant revoke on account delete, webhook signatures and push. |

The browser never sees a GitHub token: `/me` returns the user, scopes and orgs only, and error bodies are our own words (GitHub's error text, headers and request are never copied into responses). `worker/test/token-safety.test.ts` proves this for every route with a hostile GitHub that echoes the Authorization header back, and `helpers.call` scans every response of the whole Worker suite for the test tokens.

## 2. What each protection does

### Sign-in and sessions
- **OAuth web flow with PKCE and state**, code exchanged in the Worker. `next` after sign-in is resolved against our origin and refused when it has control characters or backslashes (REV-06).
- **Session lifetime: 7 days idle, 30 days at most.** Each use slides `expires_at` to 7 days from now (written at most hourly, D1 write budget), but never past 30 days after sign-in (`created_at`); `loadSessionById` also refuses rows older than 30 days. The daily cron deletes idle, too-old and revoked sessions.
- **Expiring GitHub tokens** are refreshed 5 minutes early; parallel requests that lose the single-use refresh race wait for the winner's token (REV-05). An expired access token without a refresh token means signed out.
- **Logout** revokes the row server side (an old cookie stops working at once). **Delete account** revokes the OAuth grant on GitHub and deletes the user and everything that cascades from it.

### Requests
- **CSRF:** every mutating API route needs `X-Boardapp: 1` (a custom header a cross-site form or image cannot send), plus SameSite=Lax cookies. Only the signed webhook is exempt.
- **Input:** every route validates params, query and body with the shared zod contract before the handler runs. JSON bodies over 1 MB get 413 before parsing (SA-13). SQL uses bound parameters only; GraphQL values go in variables only.
- **Rate limits** (`worker/src/ratelimit.ts`): 120 requests a minute per session, 60 a minute per IP without a session, 20 a minute per IP on `/auth/login` and `/auth/callback`. Over the limit: HTTP 429 `too_many_requests` with `Retry-After` and `retryAfter`. The bulk runner already waits and retries on 429; other queries show one friendly toast ("That was a lot of requests in a short time...") at most every 15 seconds. Signed webhook deliveries and `/health` are not limited.
  - Where the counts live: a D1 write or a Durable Object call per request would spend the free plan's D1 write and DO request budgets as fast as the Worker request budget itself, so the Worker uses Cloudflare's **Workers Rate Limiting** bindings when they are configured (free, counted per Cloudflare location) and otherwise counts in each isolate's memory (fixed one-minute windows, bounded map). The memory fallback stops a runaway script on one isolate, but is not a global guarantee. To turn on the bindings, add this to `wrangler.jsonc` (top level and `env.production`), no code change needed:
    ```jsonc
    "ratelimits": [
      { "name": "RATE_LIMIT_SESSION", "namespace_id": "1001", "simple": { "limit": 120, "period": 60 } },
      { "name": "RATE_LIMIT_IP", "namespace_id": "1002", "simple": { "limit": 60, "period": 60 } },
      { "name": "RATE_LIMIT_SIGNIN", "namespace_id": "1003", "simple": { "limit": 20, "period": 60 } }
    ]
    ```
    (Not added by this worker: the main session's `wrangler dev` reads that file.)
- **GitHub's own limits:** secondary rate limits become `rate_limited` with `retryAfter`; `/batch` spends at most 30 REST calls and returns the rest as retryable (REV-14, REV-24).

### Who can see and change what
- **GitHub decides.** Spaces, items, search, history, watchers and live updates are read with the caller's token, so nobody sees an issue they cannot open on GitHub. Live hints carry ids only; each browser refetches with its own access. Watchers are re-checked with their own token before a notification and lose the watch when access is gone (REV-01).
- **User-owned D1 rows** (filters, notifications, prefs, push subscriptions, watches) are always filtered by the session's user id.
- **Space admin actions** (remove a space, run automation as yourself) check `permissionOf(project, session) === 'admin'`, from GitHub's answer for the caller.

### Webhook automation (pull request rules and smart commits)
Before this round, webhook automation acted with the space creator's most recent session token, which broke the rule above. Now (`worker/src/automation.ts`, `handlers/automation.ts`):
- **Off by default.** A space admin turns on "Run automation from GitHub events as me" on the Automation screen, which explains that moves and comments will be made with their GitHub account. `PUT /spaces/:sid/automation/actor` records the SIGNED-IN admin only; nobody can name someone else.
- **D1 is the authority** (`automation_consent`: space, user, login, time). The config's `automation.actor` only shows it to the team; a config PATCH cannot set it, and if someone edits the README on github.com so it no longer names that person, automation skips.
- **Only that person's live session** (not revoked, inside the idle and absolute limits, token refreshed when needed). None: skip and log "no active session for <login>".
- **Write access re-checked** before acting: the Project must still open and be updatable for them, and the issue's repo must give them WRITE, MAINTAIN or ADMIN. Otherwise skip and log.
- **Visible on GitHub:** every automated move adds a comment, for example "Moved by automation (PR #12 merged)"; smart commit comments say "Posted by automation from commit abc1234 by bob".
- **Automation log** (`automation_log`, newest 50 per space, 30 days) on the Automation screen: what was done or skipped and why. It holds our own sentences, never GitHub responses.
- **Poll-mode PR rules** (spaces without webhooks) run in the viewer's own session while the board is open, only when the viewer can update the Project and write to the issue's repo, and comment the same way.
- Turning it off: the consenting person or any space admin (`DELETE /spaces/:sid/automation/actor`).

### Webhooks
- Unsigned deliveries and bodies over 25 MB are refused before the body is read (SA-13).
- HMAC-SHA-256 signature over the raw body with `WEBHOOK_SECRET`, compared in constant time; unknown or tampered deliveries get 401 and make no GitHub call. Deliveries are de-duplicated by `X-GitHub-Delivery` (recorded only after routing worked, REV-29).

### Attachments
- Uploaded through the Worker into an `attachments` branch of the item's repo, with the caller's token; file names are generated (`<uuid>-<safe name>`), size limited (10 MB, videos 25 MB); blocked names and types are refused, and the first bytes are sniffed so executables, scripts and HTML, SVG or XML documents are refused whatever the name says.
- `GET /attachments/:owner/:repo/:n/:file` proxies with the caller's token (so GitHub decides who can read it), with the type taken from our own name table, `nosniff`, the API's `default-src 'none'` CSP, and `Content-Disposition: attachment` for `download=1` and for every type the app does not preview inline.

### Browser hardening
- Worker responses: CSP (pages: `script-src 'self'` plus hashes of the inline bootstrap, no `unsafe-inline` scripts; API: `default-src 'none'`), `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP, and **HSTS** (`max-age=31536000; includeSubDomains`) on https.
- Static assets (served by the assets layer without running the Worker): the same headers from `app/static/_headers`, now including **HSTS**. Browsers ignore HSTS on plain http, so local development is unaffected.
- Issue and comment bodies are GitHub's sanitized `bodyHTML`; our own markdown preview is sanitized too.

## 3. Dependency audit (updated 2026-12-10)

**Now (2026-12-10, after the SvelteKit 3 upgrade):** `pnpm audit --prod` and `pnpm audit` (all, including dev tools) both report **no known vulnerabilities**: 0 critical, 0 high, 0 moderate, 0 low.

How it got there:
- 2026-12-09: `pnpm audit --prod` showed 5 findings, all in `@sveltejs/kit` 2.70.4 and its `cookie` 0.6.0: 1 high (DoS parsing remote-function `form` data), 1 moderate (`query.batch` collisions), 3 low. They were not exploitable here (static `adapter-static` SPA, no SvelteKit server, remote functions, form actions or prerender cache), but the only fix was SvelteKit 3.
- 2026-12-09: the dev-only findings in test tooling (`@cloudflare/vitest-pool-workers` > `miniflare` > `undici` 7.29.0, `ws` 8.21.0, `sharp` 0.35.2, the pool's own `zod` 4.4.3) were cleared with `pnpm.overrides` in the root `package.json` (undici 7.30.2, ws 8.23.1, sharp 0.35.5, zod 4.6.7). Keep those overrides.
- 2026-12-10: upgraded to SvelteKit 3.5.2 (with Vite 8.4, `@sveltejs/vite-plugin-svelte` 7.3, `@sveltejs/adapter-static` 4.0, TypeScript 6.0.3), which removes the Kit 2 and `cookie` 0.6 findings. Details in build-log.md, "SvelteKit 3 upgrade".
- The page CSP is unchanged by the upgrade: the same directives moved from `svelte.config.js` (`kit.csp`) to the `csp` option of `sveltekit()` in `app/vite.config.ts`; the built `index.html` still carries the meta policy with a hash for the inline bootstrap, and `app/static/_headers` is unchanged.

## 4. Remaining risks

1. **Rate limits without the bindings are per isolate.** Until the `ratelimits` block above is added, a distributed client can exceed 120 a minute in total. GitHub's own per-user limits still apply to every GitHub call.
2. **Automation acts as a person.** While on, anyone who can push to a linked repo or open a PR can make the consenting admin's account move items or post commit comments (only in repos where that person can write anyway, and always visibly). A GitHub App installation token would remove this; it needs a GitHub App, which cannot reach personal-account Projects (github-api-notes #4).
3. **Config lives in a README** any Project writer can edit on github.com: workflow rules and automation rules are app-side guidance, not access control. Access control is GitHub's.
4. **Token theft from a running Worker** (a bad dependency in the Worker bundle) would expose decrypted tokens in memory. The Worker has only `hono` and `zod` at runtime; keep it that way.
5. **SESSION_KEY rotation signs everyone out** (decrypt fails by design). There is no dual-key rotation.
6. **SvelteKit advisories:** cleared by the SvelteKit 3 upgrade (2026-12-10); `pnpm audit` is clean. Re-run it before each release.
7. `SpaceRoom` sockets do not re-check GitHub access during a long-lived connection (known risk from the API worker). Hints carry ids only, so a person who loses access learns only that "something changed".

## 5. Before going live (checklist)

- [ ] **Rotate the development OAuth client secret** on GitHub (it has been in `.dev.vars` on a dev Mac) and create a separate production OAuth app with the production callback URL only.
- [ ] **New `SESSION_KEY` for production** (`openssl rand -base64 32`, then `wrangler secret put SESSION_KEY --env production`); never reuse the development key. Also a new `WEBHOOK_SECRET` and VAPID key pair.
- [ ] **2FA on GitHub** for every account that owns the OAuth app, the org and the test repos (hardware key or passkey preferred), and **2FA on Cloudflare** for the account that deploys the Worker and holds D1.
- [ ] Add the `ratelimits` block to `wrangler.jsonc` (above) and confirm a 429 in a staging run.
- [ ] Apply D1 migrations in production (`0003_automation_consent.sql` is new) before deploying this Worker.
- [ ] Custom domain on https only; consider HSTS preload only after the domain is final (`includeSubDomains` already set).
- [x] Upgrade SvelteKit to 3.x and re-run `pnpm audit --prod` until it shows no high or critical findings (done 2026-12-10: SvelteKit 3.5.2, no known vulnerabilities).
- [ ] Cloudflare API tokens used for deploys scoped to Workers and D1 of this account only, kept out of the repo.
