# boardapp

boardapp is a free, open-source tracker for software teams: boards, a backlog, sprints, reports and an inbox,
built on top of GitHub. Every ticket is a GitHub issue, and every board field (status, priority, sprint, story
points, dates) is a field on a GitHub Project, so your work never leaves GitHub and there is no second database to
trust. Use the copy we host, or run your own on Cloudflare's free plan.

> Screenshot: to be added before launch (board, backlog and item view).

## How it works

- **GitHub holds the work.** Issues, labels, milestones, sub-issues and dependencies live in your repositories.
  A space is a GitHub Project (Projects v2) linked to one or more repositories; its settings (workflow, boards,
  sprint goals, rules) live in a marked block in the Project README.
- **Permissions follow GitHub.** Every GitHub call uses the signed-in person's own token, so nobody sees or changes
  more in boardapp than they can on GitHub. Tokens are encrypted on the server and never reach the browser.
- **One Cloudflare Worker runs it.** A SvelteKit single-page app served as static assets, a Hono API under `/api`,
  D1 for what GitHub cannot hold (sessions, notifications, saved filters, stars, MCP grants), a Durable Object per
  board for live updates, KV for the MCP OAuth server, and cron triggers for digests and cleanup.
- **AI assistants welcome.** boardapp is an MCP server with OAuth 2.1: connect Claude or any MCP client with read,
  write or admin permission, limited to chosen spaces.

## Features

- Scrum and kanban boards with swimlanes, WIP limits, quick filters and drag and drop
- Backlog with ranking, sprints (parallel sprints optional), versions and components
- Item view: sub-tasks, blocking links, comments, attachments, watchers, votes, work log, history, development panel
- Search with filters, saved filters, filter emails, stars, a command palette and keyboard shortcuts
- Reports: Summary, burndown, velocity, cycle time, time in status, workload, cumulative flow, dashboards
- Notifications: in-app inbox, browser push, optional email and daily digests
- Automation: pull request rules, smart commits and custom rules, always visible on GitHub
- Import from a CSV file (for example the CSV export of Jira); CSV exports of lists, search and reports
- MCP server with 127 tools, a consent screen, confirmation before anything is removed, and an audit list

## Limits

boardapp can only offer what GitHub can hold. There are no private tickets inside a repository, no custom
resolutions, no comments visible to some people only, no detailed permission schemes, and people are added on
GitHub rather than inside the app. Field edits made directly on github.com do not show in a ticket's history.
On Cloudflare's free plan one copy serves about 40 to 100 people active on the same day; Workers Paid ($5 a month)
goes far beyond that. Details: [site/help/index.html#limits](site/help/index.html#limits).

## Two ways to start

1. **Use ours.** Open the hosted copy from the website's *Try it free* button and sign in with GitHub. Read
   [Getting started](site/help/getting-started.html).
2. **Host your own.** About twenty minutes with a GitHub account and a free Cloudflare account. Follow the
   [self-hosting guide](site/help/self-hosting.html); the runbook in [replica/deploy.md](replica/deploy.md) has the
   same steps.

More help: [help desk](site/help/index.html), [AI assistants (MCP)](site/help/mcp.html),
[privacy and security](site/help/security.html).

## Local development

You need Git, a current Node.js LTS and pnpm 10 (`corepack enable`).

```sh
pnpm install
```

### Mock mode (no GitHub, no secrets)

The app has an in-memory API with seed data, used by the Playwright tests. It is the quickest way to work on the UI:

```sh
VITE_MOCK=1 pnpm dev:ui     # http://localhost:5173, or add ?mock=1 to any URL of a dev build
```

### Against GitHub

Create a GitHub OAuth app for development with the callback `http://localhost:8787/api/auth/callback`, then a
`.dev.vars` file at the repository root (git-ignored, never commit it) with `GITHUB_CLIENT_ID`,
`GITHUB_CLIENT_SECRET`, `SESSION_KEY` (`node scripts/gen-keys.mjs session`), `WEBHOOK_SECRET`
(`node scripts/gen-keys.mjs webhook`) and `DEV_MODE=1`. Push keys (`VAPID_*`) are optional.

```sh
pnpm dev          # applies local D1 migrations, builds the app, runs vite build --watch and wrangler dev
                  # open http://localhost:8787 (one URL for the app and /api)
```

For hot reload, run the API and the Vite dev server in two terminals:

```sh
pnpm dev:api      # wrangler dev on :8787 (run `pnpm --filter app build` once first)
pnpm dev:ui       # vite on http://localhost:5173, proxies /api and the live socket to :8787
```

Sign-in cookies are per host, so sign in on the same host and port you work on.

### Tests

```sh
pnpm typecheck    # tsc (shared, worker) and svelte-check (app)
pnpm test         # vitest: shared, app, and the worker inside workerd
pnpm build        # the app to app/build, a dry-run Worker bundle to worker/dist
npx playwright test --reporter=line   # end-to-end, against a mock build of the app
```

Playwright serves a mock build on port 4174 by default. To use another port, write it to the git-ignored file
`e2e/.port`. `e2e/site.spec.ts` checks the public website in `site/` on that port plus one.

## Project layout

| path | what |
| --- | --- |
| `app/` | SvelteKit single-page app (Svelte 5, Tailwind v4), with the mock API in `src/lib/mock` |
| `worker/` | Cloudflare Worker: Hono API (`src/handlers`), GitHub client, `SpaceRoom` Durable Object, MCP server (`src/mcp`), D1 migrations (`migrations/`) |
| `shared/` | Domain types, the API contract (`src/api.ts`: every route with its zod schemas), filters, reports |
| `e2e/` | Playwright specs |
| `site/` | The public website and help desk (static HTML) |
| `scripts/` | `deploy.sh` (production deploy with checks), `gen-keys.mjs` (secrets), `github-setup.sh` (repository settings) |
| `docs/` | Docs for maintainers, such as [docs/github-setup.md](docs/github-setup.md) |
| `replica/` | Design notes, architecture, security audit and deploy runbook |
| `wrangler.jsonc` | Worker config: assets, D1, KV, Durable Object, cron, and the `production` environment |

Every API route is declared once in `shared/src/api.ts`. The Worker implements it with
`implement('GET /spaces', async (c, input) => ...)` in `worker/src/handlers/`, and the app calls it only through
`app/src/lib/api.ts`. Errors are `{ error: { code, message, retryAfter?, details? } }`.

## Contributing

Contributions are always welcome, from a typo fix to a new feature, and first-time contributors are welcome too.
Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests and style, and look for issues labelled
`good first issue`. Please follow the [code of conduct](CODE_OF_CONDUCT.md).

## Security

Please report vulnerabilities privately through GitHub's private vulnerability reporting on this repository, never
in a public issue. See [SECURITY.md](SECURITY.md) and [site/help/security.html](site/help/security.html).

## License

License: to be chosen by the owner.
