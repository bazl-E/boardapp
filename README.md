<p align="center">
  <a href="https://boardapp.alcovetasks.com"><img src="site/favicon.svg" width="96" height="96" alt="boardapp logo"></a>
</p>

<h1 align="center">boardapp</h1>

<p align="center">
  <strong>Plan on a board. Keep everything in GitHub.</strong><br>
  Boards, backlogs, sprints and reports for your GitHub issues. Free, open source, and it runs on Cloudflare's free plan.
</p>

<p align="center">
  <a href="https://app.boardapp.alcovetasks.com"><strong>Try it free</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://boardapp.alcovetasks.com">Website</a>
  &nbsp;&middot;&nbsp;
  <a href="https://boardapp.alcovetasks.com/compare">Compare</a>
  &nbsp;&middot;&nbsp;
  <a href="https://boardapp.alcovetasks.com/help/">Help desk</a>
  &nbsp;&middot;&nbsp;
  <a href="https://boardapp.alcovetasks.com/help/self-hosting">Host your own</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4c3fd3" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-f38020?logo=cloudflare&logoColor=white" alt="Runs on Cloudflare Workers">
  <img src="https://img.shields.io/badge/built%20with-SvelteKit-ff3e00?logo=svelte&logoColor=white" alt="Built with SvelteKit">
  <img src="https://img.shields.io/badge/AI%20assistants-MCP%20server-191c2a" alt="MCP server for AI assistants">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/contributions-welcome-1d7448" alt="Contributions welcome"></a>
</p>

<p align="center">
  <a href="https://app.boardapp.alcovetasks.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/board-dark.png">
      <img src=".github/assets/board-light.png" width="900" alt="A boardapp sprint board: To Do, In progress, Ready for testing and Done columns with cards for GitHub issues, labels, story points and assignees">
    </picture>
  </a>
</p>

boardapp is a free, open-source tracker for software teams: boards, a backlog, sprints, reports and an inbox,
built on top of GitHub. Every ticket is a GitHub issue, and every board field (status, priority, sprint, story
points, dates) is a field on a GitHub Project, so your work never leaves GitHub and there is no second database to
trust. Use [the copy we host](https://app.boardapp.alcovetasks.com), or run your own on Cloudflare's free plan.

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

## boardapp or GitHub Projects?

Every boardapp space is a GitHub Project, so you don't have to pick one: boardapp adds Scrum, reports and the
habits of a classic tracker on top of the same data. If a board is all you need, GitHub's own is simpler.

- **GitHub on its own is enough** for a board, a table or a roadmap with custom fields and iterations; for a board
  of one repository (GitHub's repository boards, in public preview since November 2026); for sub-issues, issue
  types and dependencies; for its built-in workflows; and for keeping everything inside github.com.
- **Add boardapp** for sprints you start and complete with a goal, where unfinished work moves to the next sprint
  or the backlog; for burndown, velocity, cycle time and time in status reports; for a work log and time
  tracking; for a query language with saved filters sent by email; for automation rules with conditions; and
  for a familiar tracker when your team is leaving a paid one (it imports Jira's CSV export).
- **Or use both.** boardapp reads and writes the same Project, so people can keep using github.com beside it,
  and if you stop using boardapp you lose nothing.

More detail on [the compare page](https://boardapp.alcovetasks.com/compare#github-projects).

## Features

- Scrum and kanban boards with swimlanes, WIP limits, quick filters and drag and drop
- Repository boards: any repository's issues as a board at `/owner/repo` on the website, with the space board's
  filters (people, status, labels, milestones, authors), lanes and a List tab; read-only until you sign in
- Backlog with ranking, sprints (parallel sprints optional), versions and components
- Item view: sub-tasks, blocking links, comments, attachments, watchers, votes, work log, history, development panel
- Search with filters, saved filters, filter emails, stars, a command palette and keyboard shortcuts
- Reports: Summary, burndown, velocity, cycle time, time in status, workload, cumulative flow, dashboards
- Notifications: in-app inbox, browser push, optional email and daily digests
- Automation: pull request rules, smart commits and custom rules, always visible on GitHub
- Import from a CSV file (for example the CSV export of Jira); CSV exports of lists, search and reports
- MCP server with 127 tools, a consent screen, approval of each exact deletion or removal, and an audit list

## Limits

boardapp can only offer what GitHub can hold. There are no private tickets inside a repository, no custom
resolutions, no comments visible to some people only, no detailed permission schemes, and people are added on
GitHub rather than inside the app. Field edits made directly on github.com do not show in a ticket's history.
On Cloudflare's free plan one copy serves about 40 to 100 people active on the same day; Workers Paid ($5 a month)
goes far beyond that. Details: [the help desk](https://boardapp.alcovetasks.com/help/#limits).

## Two ways to start

1. **Use ours.** Open [app.boardapp.alcovetasks.com](https://app.boardapp.alcovetasks.com) and sign in with GitHub. Read
   [Getting started](https://boardapp.alcovetasks.com/help/getting-started).
2. **Host your own.** About twenty minutes with a GitHub account and a free Cloudflare account. Follow the
   [self-hosting guide](https://boardapp.alcovetasks.com/help/self-hosting).

**Just looking?** Change `github.com` to `boardapp.alcovetasks.com` in any repository's address and its issues open as
a board, with no setup: try [boardapp.alcovetasks.com/microsoft/vscode](https://boardapp.alcovetasks.com/microsoft/vscode).
Public repositories open without signing in; sign in with GitHub to move cards, comment and open issues. Any size
works: issues load 100 at a time with the real totals, and search and filters run on GitHub, so they reach every issue.

More help: [help desk](https://boardapp.alcovetasks.com/help/), [AI assistants (MCP)](https://boardapp.alcovetasks.com/help/mcp),
[privacy and security](https://boardapp.alcovetasks.com/help/security).

## Made by Pizazoo

boardapp is made by [Pizazoo](https://pizazoo.com), which also makes these apps:

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <a href="https://pizazoo.com"><img src=".github/assets/pizazoo.png" width="72" height="72" alt="Pizazoo app icon"></a><br>
      <a href="https://pizazoo.com"><strong>Pizazoo</strong></a><br>
      <sub>AI screenshot organizer for Mac, iPhone and iPad. Sorts every screenshot into categories on your device. No account, no subscription.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <a href="https://kuttyphonics.com"><img src=".github/assets/kuttyphonics.png" width="72" height="72" alt="Kutty Phonics app icon"></a><br>
      <a href="https://kuttyphonics.com"><strong>Kutty Phonics</strong></a><br>
      <sub>English phonics for Kerala kids, taught in Malayalam and English. The 48 sounds of English in 11 games, no ads, ages 3 to 8.</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <a href="https://alcovetasks.com"><img src=".github/assets/alcove.png" width="72" height="72" alt="Alcove app icon"></a><br>
      <a href="https://alcovetasks.com"><strong>Alcove</strong></a><br>
      <sub>A free to-do list, planner and notebook for your Mac menu bar, iPhone and iPad. Quick add from anywhere, meeting notes, notes that do the math.</sub>
    </td>
  </tr>
</table>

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
| `docs/` | Docs for maintainers: [docs/github-setup.md](docs/github-setup.md), and the design of customer tickets with the plan for crash reports and chat, [docs/customer-support.md](docs/customer-support.md) |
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

MIT. See [LICENSE](LICENSE).
