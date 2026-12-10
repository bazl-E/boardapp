# GitHub repository setup

The settings that keep `main` and the production deploy safe once the repository is public. Nothing here is applied
by a commit: the owner applies it once, either by hand in the browser or with
[`scripts/github-setup.sh`](../scripts/github-setup.sh), which shows each change and asks before making it:

```sh
gh auth login                       # as the repository owner
scripts/github-setup.sh             # dry run: prints the plan, changes nothing
scripts/github-setup.sh --apply     # asks y/N before each change
```

The script is idempotent (it updates its ruleset by name and skips what already exists) and never handles secret
values.

## 1. Ruleset on `main`

Settings, Rules, Rulesets, **New branch ruleset**. Name `main protection`, enforcement **Active**, target the
default branch.

| setting | value | why |
| --- | --- | --- |
| Restrict deletions | on | `main` cannot be deleted by accident or by a stolen token. |
| Block force pushes | on | Published history cannot be rewritten under people who forked it. |
| Require linear history | on | Squash or rebase merges only, so every change on `main` is one reviewable step and easy to revert. |
| Require a pull request before merging | on, **1** approval | Nothing reaches `main` (and so the deploy) without review. |
| Require review from Code Owners | on | `.github/CODEOWNERS` names `@bazl-E` for every path, so the owner reviews every change, including workflows. |
| Dismiss stale approvals when new commits are pushed | on | An approval covers the code that was reviewed, not code added after. |
| Require status checks to pass | on, "require branches to be up to date" | Checks: `Typecheck, unit tests and build` and `Playwright (mock)` (job names in `ci.yml`). Broken code cannot merge. |
| Bypass list | Repository admin role only (the owner), mode "always" | The owner cannot approve their own pull request, so they need a way to merge their own work and to fix an emergency. No one else can bypass. |

Also under Settings, General, Pull Requests: allow squash and rebase merging, turn off merge commits, and turn on
"Automatically delete head branches".

Add `Analyze (javascript-typescript)` (CodeQL) as a required check later, once it has run green a few times.

## 2. Actions

Settings, Actions, General.

| setting | value | why |
| --- | --- | --- |
| Actions permissions | Allow `bazl-E`, and select non-`bazl-E`, actions: GitHub-owned actions, plus `pnpm/action-setup@*` | Only the actions the workflows use can run. Add a pattern when a workflow needs a new action. |
| Approval for running fork pull request workflows | **Require approval for all external contributors** | Fork code runs only after the owner has read it; protects the runner minutes and stops drive-by attacks on CI. |
| Workflow permissions | **Read repository contents and packages permissions** | `GITHUB_TOKEN` is read-only unless a workflow asks for more (CodeQL asks for `security-events: write`, nothing else does). |
| Allow GitHub Actions to create and approve pull requests | **off** | A workflow, including one changed in a pull request, cannot open or approve pull requests to get code past review. |

How the workflows stay safe:

- `ci.yml` uses `pull_request` (never `pull_request_target`), has `permissions: contents: read`, checks out with
  `persist-credentials: false` and uses no secrets. Fork code runs with nothing worth stealing.
- `deploy.yml` runs only on `bazl-E/boardapp`, only from `main` (push or manual start), and its deploy job uses the
  `production` environment, so it waits for the owner's approval and only then gets the Cloudflare secrets.
- `codeql.yml` and Dependabot need no secrets.

### Pin the actions

Every third-party action in the workflows is pinned to a full commit SHA, with its release tag in a comment (for
example `actions/checkout@11d5960a... # v4.4.0`). A tag can be moved to other code; a SHA cannot. Dependabot (the
github-actions ecosystem in `.github/dependabot.yml`) opens pull requests that move the pins forward, so they do not
go stale. To check a pin by hand: `gh api repos/<owner>/<action>/commits/<tag> --jq .sha`.

## 3. The `production` environment

Settings, Environments, **New environment** `production`.

| setting | value | why |
| --- | --- | --- |
| Required reviewers | `bazl-E` | Every deploy waits until the owner approves the run. |
| Deployment branches and tags | Selected branches: `main` | Another branch, a tag or a fork's branch can never deploy, even if a workflow is changed. |
| Environment secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Only jobs in this environment (after approval) can read them. Never add them as repository secrets. |
| Environment variables | `BOARDAPP_D1_ID`, `BOARDAPP_KV_ID`, `BOARDAPP_DOMAIN` (the app's custom domain), `BOARDAPP_SITE_DOMAIN` (the website's), `BOARDAPP_MAIL_PROVIDER` and `BOARDAPP_MAIL_FROM` (email) | Identifiers, not credentials. `scripts/deploy.sh` and `scripts/deploy-site.sh` read them, so `wrangler.jsonc` keeps its placeholders for forks. |

The Cloudflare API token: Cloudflare dashboard, My Profile, API Tokens, **Create Token**, custom token limited to
this account, with **Account: Workers Scripts: Edit**, **Account: D1: Edit**, **Account: Workers KV Storage: Edit**
and **Account: Account Settings: Read**, plus **Zone: Workers Routes: Edit** and **Zone: DNS: Edit** for the zone that
holds the custom domains (only that zone). Set a token expiry and renew it.

```sh
gh secret set CLOUDFLARE_API_TOKEN --env production --repo bazl-E/boardapp
gh secret set CLOUDFLARE_ACCOUNT_ID --env production --repo bazl-E/boardapp
```

The production ids and domains come from the environment variables above, so nothing in `wrangler.jsonc` changes
(`scripts/deploy.sh` refuses to run while a placeholder is neither filled in the file nor given in the environment).
The Worker's own secrets (`GITHUB_CLIENT_SECRET`, `SESSION_KEY` and the rest) stay in Cloudflare
(`wrangler secret put`) and never go to GitHub. Watch the first deploy run: `wrangler d1 migrations apply` asks for
confirmation on a terminal and answers yes on its own in CI; if it ever waits for input, apply the migrations by hand
once and rerun.

## 4. Code security

Settings, Code security (Advanced Security on public repositories is free).

| setting | value | why |
| --- | --- | --- |
| Secret scanning | on | GitHub flags tokens and keys committed anywhere in the history. |
| Push protection | on | A push that contains a recognised secret is blocked before it is public. |
| Private vulnerability reporting | on | `SECURITY.md` and the help desk send reporters here; reports stay private. |
| Dependabot alerts | on | Known vulnerable dependencies are flagged. |
| Dependabot security updates | on | Pull requests that fix vulnerable dependencies open on their own. |
| Dependabot version updates | from `.github/dependabot.yml` | Weekly, minor and patch updates grouped into one pull request per ecosystem. |
| Code scanning | CodeQL from `.github/workflows/codeql.yml` (not "default setup") | Pull requests and `main` are scanned, plus a weekly run. Use either the workflow or default setup, not both. |

## 5. Check

After applying, open a test pull request from a branch: the two CI checks must run and be required, the merge button
must ask for a code owner's review, and a push to `main` must start Deploy and wait for approval on the
`production` environment.
