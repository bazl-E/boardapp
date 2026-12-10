# Open-source docs, help desk and GitHub setup

Date: 2026-12-10. Branch `oss-docs`. Everything was written from the code (`worker/src`, `shared/src/api.ts`,
`app/src`, `wrangler.jsonc`, `scripts/`), with replica/deploy.md, security.md, security-audit.md and mcp.md as guides.
Where they disagreed, the code won (differences listed under "Found while writing").

## What was made

**Help desk (`site/help/`)**, same header, footer, fonts and `site.css` as the landing page, light theme only:

| page | content |
| --- | --- |
| `index.html` | Search box that filters guide cards and FAQ as you type (no libraries, `/` focuses it, Escape clears), six guide cards, 36 FAQ entries in 9 groups as accordions (keyboard accessible, linkable by `#id`, smooth, off with reduced motion), and `#limits` (what GitHub cannot hold, 40 to 100 active people a day on the free plan, $5 plan beyond) |
| `getting-started.html` | Sign in, the five scopes, creating a space, board, backlog and first sprint, inviting teammates, CSV import, keyboard shortcuts (from `ShortcutsDialog.svelte`), sign out and account deletion |
| `self-hosting.html` | Prerequisites through D1, KV, Durable Object, OAuth app (callback `/api/auth/callback`, shared with MCP), every secret and variable from `worker/src/env.ts`, push keys, email (Resend), deploy steps of `deploy.sh`, webhooks versus polling, rate limit bindings, custom domain, the site's app address meta tag, updating and rollback, backups, troubleshooting |
| `mcp.html` | Claude Code, Claude Desktop and other clients, consent screen, scopes, space limits, confirm, Connected apps audit and revoke, prompt-injection safety, tools by area |
| `security.html` | What is stored where, encryption, permissions follow GitHub, the hosted copy, data safety, private vulnerability reporting (no finding numbers) |
| `privacy.html` | Draft privacy notice for the hosted copy, marked as a draft at the top, `noindex`; processors Cloudflare, GitHub, browser push services, Resend if enabled; no names or contact details |

Shared files: `site/assets/docs.css` (table of contents that highlights the section in view and folds on phones,
70-character text column, code blocks with copy buttons, callouts, previous and next links) and
`site/assets/docs.js`. The links from `index.html` and `compare.html` into `help/` all resolve, including
`help/#limits`.

**Repository docs:** `README.md` (rewritten for the public), `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`
(Contributor Covenant 2.1 in plain words), `.github/ISSUE_TEMPLATE/` (bug and feature forms, `config.yml` with blank
issues off and links to the help desk and private reporting), `.github/PULL_REQUEST_TEMPLATE.md`. No LICENSE file.

**GitHub setup (files only, nothing applied):** `.github/workflows/ci.yml`, `deploy.yml`, `codeql.yml`,
`.github/dependabot.yml`, `.github/CODEOWNERS`, `docs/github-setup.md` and `scripts/github-setup.sh` (dry run by
default, `--apply` asks before each change, never handles secret values). The script was not run.

## Checks

- `e2e/site.spec.ts` (22 tests): every site page at 1280 and 375 px without console errors or sideways scroll, every
  internal link and anchor resolves, help search filters, an FAQ opens and closes with the keyboard and from its
  link, the limits section, copy buttons and the table of contents. It serves `site/` itself on the e2e port + 1.
- Workflow, Dependabot and issue form YAML parse with PyYAML; no workflow uses `pull_request_target`, all have
  top-level `permissions: contents: read`.
- `pnpm -r typecheck` clean; `pnpm test`: shared 287, app 482, worker 483 passed.
- Whole Playwright suite (port 4196): 419 passed, 125 skipped (live-GitHub and opt-in specs), 0 failed.
- `scripts/github-setup.sh` was not syntax-checked with `bash -n` (that command needed an approval this session could
  not get); run `bash -n scripts/github-setup.sh` once, then the dry run.

## Decisions for the owner

1. **License.** README says "License: to be chosen by the owner". The footer of `site/index.html` and
   `site/compare.html` links to `LICENSE`, which 404s until a license is added (the help pages link to Issues
   instead).
2. **Conduct contact.** `CODE_OF_CONDUCT.md` has the literal placeholder `[conduct contact to be set by the owner]`.
3. **Hosted address.** Every site page (including `site/help/*.html`) has
   `<meta name="boardapp-app-url" content="http://127.0.0.1:8787">`. Set the hosted copy's address in all eight
   pages before publishing the site. The issue template's help desk link points at `site/help` on GitHub; switch it to
   the website once it is live.
4. **Privacy notice.** `site/help/privacy.html` is a draft from the code. Review it (and have it checked where the
   law requires) before launch, then remove the draft box and the `noindex` tag. It names no person and sends contact
   through the repository.
5. **Account deletion has no button.** `DELETE /api/me` exists and works, but no screen calls it. The help pages
   explain a browser-console call as the current way. Adding a "Delete account" button (profile menu or a settings
   page, typed confirmation) is recommended before launch; then update `getting-started.html#sign-out` and the FAQ.
6. **`user:email` scope is unused.** `OAUTH_SCOPES` asks for it, but nothing reads GitHub email addresses (email
   notifications use an address the person types and confirms). Dropping it would make sign-in ask for less; the
   docs say plainly that it is requested but not used.
7. **Webhooks are manual.** New spaces always start in polling mode and the Worker never registers webhooks (the
   architecture note says it does when the creator is a repo admin). The self-hosting guide explains adding a repo
   webhook by hand (`/api/webhooks/github`, JSON, `WEBHOOK_SECRET`, events). Either build automatic registration or
   keep it documented.
8. **Pin the actions.** Commit SHAs could not be found offline, so the workflows use major tags. The list to pin is in
   `docs/github-setup.md`.
9. **Landing page demo.** The MCP chat demo on `site/index.html` shows `move_item` and `assign_item`; the real tools
   are `update_item` / `set_item_fields`. Not changed here.

## Settings to apply (details and reasons in docs/github-setup.md)

- Ruleset `main protection` on the default branch: pull request with 1 approval, code owner review, dismiss stale
  approvals, required checks `Typecheck, unit tests and build` and `Playwright (mock)` (up to date), block force
  pushes and deletion, linear history, bypass only for the repository admin role.
- Merge settings: squash and rebase only, delete head branches.
- Actions: approval required for all outside contributors, read-only `GITHUB_TOKEN`, Actions may not create or
  approve pull requests, only GitHub-owned actions plus `pnpm/action-setup`.
- Environment `production`: required reviewer `bazl-E`, deployment branch `main` only, secrets
  `CLOUDFLARE_API_TOKEN` (Workers Scripts, D1, KV edit, Account Settings read) and `CLOUDFLARE_ACCOUNT_ID`.
- Commit the real production D1 id, KV id and `APP_URL` in `wrangler.jsonc` before the first Actions deploy.
- Secret scanning with push protection, private vulnerability reporting, Dependabot alerts and security updates.

## Found while writing (code wins)

- replica/deploy.md says email is "not used"; the code has Resend email (`MAIL_PROVIDER=resend` in production,
  needs `RESEND_API_KEY` and `MAIL_FROM`).
- architecture.md says one daily cron; `wrangler.jsonc` has an hourly and a daily trigger.
- architecture.md says webhooks are registered automatically; see decision 7.

## After the merge (main session, 2026-12-10)

- License: MIT (LICENSE at the root, README updated), chosen by the owner.
- Actions pinned to full commit SHAs (looked up with `gh api`), so the "Pin the actions" step is done.
- The landing page's assistant demo now names real tools: `set_item_fields`, `update_item` and `merge_items`.
