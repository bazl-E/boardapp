# boardapp

A Jira-style board and work-management app on top of GitHub (Projects v2, issues, sub-issues).
GitHub holds the work; Cloudflare (one Worker with Static Assets, D1, a Durable Object) runs the app for $0.
Design and plan: [replica/architecture.md](replica/architecture.md).

## Layout

| path | what |
| --- | --- |
| `shared/` | domain types, zod schemas, the API contract (`src/api.ts`: route map + typed client), config codec, field option builders, filters, item keys |
| `worker/` | Hono API under `/api`, session middleware, GitHub client, `SpaceRoom` Durable Object, D1 migrations |
| `app/` | SvelteKit 3 + Svelte 5 single-page app (adapter-static), Tailwind v4 with the design tokens |
| `wrangler.jsonc` | Worker config: assets (`app/build`), D1 `DB`, Durable Object `SPACE_ROOM`, daily cron |

## Setup

```sh
pnpm install
# .dev.vars (not committed) needs GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, SESSION_KEY, WEBHOOK_SECRET, DEV_MODE=1
pnpm db:migrate:local      # apply worker/migrations to the local D1
```

## Develop

**One URL (default):** `pnpm dev` applies the local migrations, builds the app, then runs `vite build --watch`
and `wrangler dev` together. Open http://localhost:8787: wrangler serves the built SPA and `/api/*`.
App changes rebuild in a second or two; reload the page.

**Fast UI work (hot reload):** run the API and the Vite dev server in two terminals:

```sh
pnpm dev:api   # wrangler dev on :8787 (serves app/build, so run `pnpm --filter app build` once first)
pnpm dev:ui    # vite on http://localhost:5173, proxies /api (and the live WebSocket) to :8787
```

Sign-in cookies are set for the host you use, so sign in on the same port you work on.

## Check

```sh
pnpm typecheck   # tsc (shared, worker) and svelte-check (app)
pnpm test        # vitest: shared unit tests, worker tests in workerd (@cloudflare/vitest-pool-workers)
pnpm build       # app to app/build, worker dry-run bundle to worker/dist
```

## Deploy

Production runs on Cloudflare's free plan as `wrangler.jsonc`'s `env.production` (the top level stays the
local dev config). Follow [replica/deploy.md](replica/deploy.md): sign in with `npx wrangler login`, create the
D1 database, a production GitHub OAuth app and the secrets, then run `scripts/deploy.sh` (checks, tests, build,
remote migrations, deploy, health check). Never set `DEV_MODE` in production.

## Contracts for contributors

- Every API route is in `shared/src/api.ts` (`routes`). The Worker registers all of them; a route without a
  handler answers 501. Implement one with `implement('GET /spaces', async (c, input) => ...)` in a module under
  `worker/src/handlers/` imported from `worker/src/handlers/index.ts`.
- The app calls the API only through `app/src/lib/api.ts` (`api('GET /spaces/:sid', { params: { sid } })`).
- Errors are `{ error: { code, message, retryAfter?, details? } }`.
