# Contributing to boardapp

Thank you for helping. Contributions are always welcome: bug reports, ideas, docs, tests, fixes and features.
If you are new to open source, start with an issue labelled `good first issue`; we are happy to help you through
your first pull request.

By taking part you agree to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Setup

You need Git, a current Node.js LTS and pnpm 10 (`corepack enable` picks up the pinned version).

```sh
git clone https://github.com/<you>/boardapp.git   # your fork
cd boardapp
pnpm install
```

The quickest way to work on the UI needs no GitHub app and no secrets: mock mode runs the app against an in-memory
API with seed data.

```sh
VITE_MOCK=1 pnpm dev:ui    # http://localhost:5173
```

To run against real GitHub, follow "Against GitHub" in the [README](README.md#local-development): a development
OAuth app and a git-ignored `.dev.vars` file. Never commit `.dev.vars`, keys or tokens, and never paste them into
issues or pull requests.

## Branches and pull requests

1. Fork the repository and create a branch from `main` with a short descriptive name (`fix-backlog-rank`,
   `mcp-version-tools`).
2. Keep a pull request to one change. Small pull requests are reviewed faster.
3. Open the pull request against `main` and fill in the template: what changed, why, and how you tested it.
   Add screenshots for UI changes (desktop and a 375 px phone width).
4. CI runs typecheck, unit tests, the build and the Playwright suite. A maintainer from CODEOWNERS reviews.
   Pull requests are merged with a linear history (squash or rebase), so you do not need to tidy every commit.

Workflows from first-time contributors wait for a maintainer's approval before they run. That is normal.

## Tests to run before you push

```sh
pnpm -r typecheck
pnpm test
pnpm build
npx playwright test --reporter=line
```

`scripts/ci-local.sh [commit]` runs the same checks as CI on a clean copy of a commit, with the Node version of
`ci.yml`. Maintainers use it before a merge while GitHub Actions is unavailable, and put the result in the pull
request. It does not run CodeQL.

- Add or update a unit test next to the code you change (`shared/test`, `app/test`, `worker/test`).
- Worker tests run inside workerd with a mocked GitHub; they never call the real GitHub and need no secrets.
- UI behaviour gets a Playwright spec in `e2e/` against the mock. If port 4174 is busy, write another port to the
  git-ignored file `e2e/.port`.
- Changes to the website in `site/` are checked by `e2e/site.spec.ts` (console errors, sideways scroll at 1280 and
  375 px, internal links).

## Code style

- TypeScript everywhere, strict. Validate input with the zod schemas in `shared/src/api.ts`.
- Follow the formatting of the file you are in (tabs in `app/`, `worker/` and `shared/`).
- **No em-dashes** (the long dash) in any text: UI copy, docs, comments, commit messages. Use commas, colons,
  periods or parentheses. En-dashes in number ranges are fine.
- **Plain English UI copy:** sentence case, active voice, short words. Say what happened and what to do next
  ("You need write access to import."), never blame the person.
- Every GitHub call uses the signed-in person's token. Never add a shared or server-wide GitHub token.
- Anything that removes data asks first and says what will happen.
- Keep the Worker's runtime dependencies small; propose new dependencies in an issue first.
- Public text never names other trackers, except to say the importer reads "the CSV export of Jira".

## Adding an API route and its MCP tool

1. Declare the route in `shared/src/api.ts` (`routes`) with its params, query, body and response schemas.
2. Implement it in a module under `worker/src/handlers/` with `implement('POST /things', async (c, input) => ...)`,
   imported from `worker/src/handlers/index.ts`. A declared route without a handler answers 501.
3. Add a mock handler in `app/src/lib/mock/` so the UI and Playwright work without GitHub.
4. Give it an MCP tool: add an entry to `TOOLS` in `worker/src/mcp/tools.ts` with `name`, `route`, `scope`
   (`read`, `write` or `admin`), `title`, `description`, `space` (`required` when it acts inside a space), and
   `query`, `body`, `destructive` or `allSpaces` as needed. Anything that deletes or removes is `destructive`.
   If a route should not be a tool, add it to `NOT_TOOLS` with the reason.
5. Run `pnpm --filter @boardapp/worker test`. `worker/test/mcp/coverage.test.ts` fails when a route has neither a
   tool nor a reason, and checks that space-limited connections cannot reach outside their spaces.
6. Write a clear tool description (it is what assistants read), and update the summary in `site/help/mcp.html` if the tool opens a new area.

## Adding a D1 migration

1. Create the next numbered file in `worker/migrations/`, for example `0016_my_change.sql`
   (`npx wrangler d1 migrations create boardapp my_change` does it for you).
2. Migrations only add: new tables, columns with defaults, indexes. Never drop or rename something running code
   still reads; production may run the previous version for a while (rollbacks restore code, not the database).
3. Rows that belong to a person reference `users (id) on delete cascade`, so deleting an account removes them.
   Anything that grows gets a cleanup in the daily cron (`cleanup` in `worker/src/index.ts`).
4. Apply it locally with `pnpm db:migrate:local`. Worker tests apply every migration automatically.
5. Production gets it from `scripts/deploy.sh`.

## Commit messages

- First line: what changed, in plain words, under about 72 characters ("Backlog: keep rank when a sprint closes").
  A short area prefix (`Board:`, `MCP:`, `Worker:`, `Docs:`) helps.
- Then a blank line and, if useful, why and anything a reviewer should know.
- Reference issues with `Fixes #123` where it applies.

## Good first issues

Look for the `good first issue` label. Good places to start:

- copy and accessibility fixes (labels, focus order, screen reader text);
- a missing test for an existing route or component;
- small help desk improvements in `site/help/`;
- mock API gaps in `app/src/lib/mock/`.

Comment on the issue to say you are working on it, and ask questions there whenever you are stuck.

## Security

Never report a vulnerability in a public issue or pull request. Use private vulnerability reporting; see
[SECURITY.md](SECURITY.md).
