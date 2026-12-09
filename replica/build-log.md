# Build log

## 2026-12-09 12:02, milestone 0 (scaffold), bazi@ worker

Milestone 0 is done and committed on `main` as `35e94f9`. Every verification step passed, including the live check against `wrangler dev`.

## What was built
- **Workspace:** pnpm workspace with `shared/`, `worker/` and `app/`. Root scripts are `dev`, `dev:api`, `dev:ui`, `build`, `test`, `typecheck` and `db:migrate:local`. There is a short root `README.md` covering both dev flows.
- **`shared/`** (zod 4):
  - `domain.ts`: all the domain types and schemas. `SpaceConfig` matches the config block in architecture.md exactly.
  - `api.ts`: all 67 routes as `{params, query, body, response}`, plus `createApiClient(fetchImpl)`.
  - `config.ts`: the README codec, plus `bumpRev`, `assertRev` and `defaultConfig`.
  - `fieldOptions.ts`: builds option and iteration lists. It throws `dropped_id` if an existing id would be lost.
  - `filters.ts` and `keys.ts`: as specified.
- **`worker/`:**
  - `wrangler.jsonc` is at the repo root, set up as specified. `0001_init.sql` is a copy of `schema.sql`.
  - Hono app under `/api`: health route, session middleware (AES-256-GCM token, cookie `__Host-session`, or `session` on http://localhost), `createSession`/`destroySession`, `github.ts` with error mapping, and a daily cleanup on the cron.
  - All 67 routes are registered. Each one checks the CSRF header, the session and the input, then returns 501. `SpaceRoom` uses the WebSocket Hibernation API and has a `sendHint()` helper.
- **`app/`:** SvelteKit 2 with Svelte 5 runes, a static SPA, Tailwind v4 with `tokens.css` copied in and the `@theme` block from `tailwind.md`. It has the 8 route skeletons, the `/s/[key]` shell layout, a TanStack Query provider, `lib/api.ts`, and a Vite proxy from `/api` to :8787 (WebSocket included).
- **`.dev.vars`:** I appended `SESSION_KEY`, `WEBHOOK_SECRET` and `DEV_MODE=1`, and set `chmod 600`. The two GitHub lines are untouched.

## Commands that passed (in order)
`pnpm install`, `pnpm -r typecheck`, `pnpm test` (shared 32 tests, worker 5 tests), `pnpm build`, `CI=1 pnpm db:migrate:local`, then `npx wrangler dev --port 8787` with these results:
- `/api/health` returns `{"ok":true,...}`.
- `/spaces` returns the SPA's index.html.
- `/api/x` returns a 404 JSON error.
- `/api/spaces` returns 401 JSON.

I stopped wrangler afterwards and port 8787 is free. I removed `worker/dist` and kept `app/build` so the next worker's `wrangler dev` works straight away.

## Stubbed or skipped
- All route handlers return 501. OAuth, the PKCE helpers and the 30-minute access re-check in `SpaceRoom` are not written. The query language (`shared/query/`) is not started.
- CI and Playwright are not set up. `app` has no unit tests; its `test` script just prints a message.
- I committed `replica/` along with everything else.

## Contract decisions for the next workers
1. **Adding a route:** write `implement('GET /spaces', async (c, {params, query, body, session}) => ...)` in `worker/src/handlers/<area>.ts` and import it in `handlers/index.ts`. Return a plain object for JSON, `null` for a 204, or a `Response` for redirects and WebSocket upgrades.
2. **Item routes take a space id:** `/items/:iid` routes have `sid` in the body, or in the query for GET and DELETE, so the Worker knows which Project and config to use.
3. **Routes with no id in the path:** for components, versions and filters, the name, title or id goes in the body, including for PATCH and DELETE, because architecture.md gives those routes no id segment.
4. **Field writes:** `PATCH /items/:iid/fields` takes `{sid, field, value}`, where field is one of `status`, `priority`, `sprint`, `points` or `due`, and `null` clears it.
5. **`Item` field names:** `statusId`, `priorityId` and `sprintId` hold GitHub option or iteration ids. `type` is the work type name, `milestone` is the version title, and `repo` is the repo node id.
6. **Filters:** values inside one facet are OR'ed and facets are AND'ed. `'none'` matches an empty value, and `'me'` and `'unassigned'` work for assignees.
7. **Iterations:** `buildIterations` keeps completed iterations automatically. Use `iterationEnd` and `durationBetween` to convert between end dates and durations.
8. **Errors:** every error is `{error: {code, message, retryAfter?, details?}}`. A revoked GitHub token gives 401 with code `github_unauthorized`.
9. **Versions differ from the brief:**
   - SvelteKit 2 (`^2.70`) with Vite 7 and `vite-plugin-svelte` 6. I pinned Kit 2 because the latest is Kit 3, which also needs TypeScript 6 or later.
   - TypeScript `~5.9` everywhere, because pnpm resolved TypeScript 7 and svelte-check needs the 5.x API.
   - `@cloudflare/vitest-pool-workers` 0.23 needs vitest 4.1, so `worker` uses vitest 4.1 and `shared` uses vitest 5. That package is deprecated in favour of `@cloudflare/vitest-plugin`.
   - Its bundled workerd only supports compatibility dates up to 2026-08-22, so the worker tests override the date. `wrangler.jsonc` keeps 2026-12-09.
10. **Fast UI flow:** `pnpm dev:api` serves `app/build`, so run `pnpm --filter app build` once before it. Then `pnpm dev:ui` on :5173.

## 2026-12-09 12:55, milestone 1 (API worker), worker/ and shared/

All 67 contract routes have a handler (a test fails if one is left at 501). Commits `0e1d32d` to `ef4d8d8` on `main`, plus this section.

### Routes implemented and tested (Vitest, GitHub mocked)
- Auth: login (state + PKCE S256 in an AES-GCM encrypted 10-minute cookie, `oauth` on http://localhost, `__Host-oauth` on https), callback (state check, code exchange with verifier, user upsert, session), logout, `/me`, token refresh when GitHub issues expiring tokens, `DELETE /me`.
- Spaces: `POST /spaces` (steps createProject, linkRepos, status, priority, sprint, points, due, config, spaceRepos; each checks before it creates; retry with `spaceId`), statuses PUT (moveTo required, items moved before the option is removed), config PATCH (409 on a stale rev), `GET /spaces`, `GET /spaces/:sid`, components POST, versions GET.
- Items: list (cursor), create (clientRequestId marker, retry reuses the issue, issue type falls back to a `type:` label), detail (with a fallback query), fields (done closes first, leaving done reopens), comments POST, batch (aliased mutation, partial errors, `retryAfter`).
- Sprints: create (ids resent), start (409 while another is active), complete (open item ids + target).
- Live: WebSocket upgrade into `SpaceRoom` after a GitHub access check, hint delivery. Webhooks: signature reject, dedupe by delivery id, routing by repo or Project.
- D1 routes: watch, saved filters, notifications and read, notification prefs, push subscription storage.

### Implemented but not covered by a test
adopt, labels GET/PUT, work-types, members, repos GET/PUT, priorities PUT, items PATCH, rank, children, blocked-by, relates, close, transfer, delete, comments GET/PATCH/DELETE, reactions, sprints PATCH/DELETE, components GET/PATCH/DELETE, versions POST/PATCH/DELETE, markdown, search.

### Stubbed or skipped
- Webhook registration on GitHub (spaces stay in `poll` mode), the 30-minute access re-check in `SpaceRoom`, sending notifications and Web Push (storage only), the query language in `/search` (plain text plus repo qualifiers; the shared filter engine is not applied).

### Tests
- worker: 45 tests in 6 files; shared: 32. `pnpm --filter @boardapp/worker --filter @boardapp/shared typecheck` passes. `pnpm -r typecheck` currently fails only in `app/` (the app worker's in-progress `CompleteSprintDialog` import).
- `@cloudflare/vitest-pool-workers` 0.23 has no `fetchMock`, so tests stub the global `fetch` (`worker/test/helpers.ts`, `GitHubMock`: GraphQL matched by operation name, REST by method and path) and call `app.fetch` in-process. Every GraphQL document in the Worker is named for this reason.
- Smoke test on `wrangler dev --port 8788`: health 200, login 302, `/me` 401, POST without `X-Boardapp` 403, bad webhook signature 401, callback without cookie 400. Stopped afterwards.

### shared/ changes
`LiveHint` sprints variant gets an optional `id`. Behaviour notes for the app (positions of -1 on single-item responses, cursors, `afterItemId` forms, `pendingMoves`, batch results without items) are in `shared/CHANGES.md`.

### Known risks
- Nothing has run against real GitHub. Unverified GraphQL names: `ProjectV2ItemStatusChangedEvent { previousStatus status project }`, `blockedBy`/`blocking`, `addBlockedBy(blockingIssueId)`, option `id` in `updateProjectV2Field` input, creating an ITERATION field with an empty list (retried with "Sprint 1" on error).
- GitHub's built-in Project workflow sets Done on close asynchronously; it can still land after our explicit status write.
- `GET /spaces` lists every space row in D1 (up to 100) filtered by what the user can read on GitHub; fine for a small install, not for many users.
- Item list CPU: up to 10 pages (1,000 items) parsed per request; may need fewer pages on the free plan's 10 ms CPU limit.
- Viewer permission `admin` is a guess (Project owner is the user, or admin on a linked repo).
